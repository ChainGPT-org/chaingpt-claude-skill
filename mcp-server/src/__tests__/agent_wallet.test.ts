import { findTemplate } from '../lib/agent-policy-templates.js';
/**
 * Agent wallet tests — keystore round-trip + policy gate + tool surface.
 *
 * Uses a tmp keystore + policy file path via env vars to avoid touching
 * the user's real ~/.chaingpt-mcp/agent-wallet/ during tests.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import './_setup.js';
// Never touch the real OS keychain from tests — force env-var-only resolution.
process.env.CHAINGPT_DISABLE_KEYCHAIN = '1';
process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = 'super-long-passphrase-for-tests-only-1234';

const TMP = mkdtempSync(join(tmpdir(), 'chaingpt-agent-wallet-test-'));
process.env.CHAINGPT_KEYSTORE_FILE = join(TMP, 'keystore.json');
process.env.CHAINGPT_AGENT_POLICY_FILE = join(TMP, 'policy.json');

import { agentWalletTools, handleAgentWalletTool, _stopUiForTests } from '../tools/agent_wallet.js';
import { initKeystore, loadAccount, isKeystoreInitialized } from '../lib/agent-keystore.js';
import { checkPolicy, loadPolicy, type TxIntent } from '../lib/agent-policy.js';
import { rmSync as rmS } from 'node:fs';

function resetState() {
  try { rmS(process.env.CHAINGPT_KEYSTORE_FILE!, { force: true }); } catch {}
  try { rmS(process.env.CHAINGPT_AGENT_POLICY_FILE!, { force: true }); } catch {}
}

// The dashboard reads balances from public nodes. Here every node answers 0; requests to the dashboard itself go through.
const realFetch = globalThis.fetch;
beforeAll(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) =>
    String(url).startsWith('http://127.0.0.1:') ? realFetch(url, init) : new Response('{"jsonrpc":"2.0","id":1,"result":"0x0"}'));
});

afterAll(() => {
  _stopUiForTests();
  rmSync(TMP, { recursive: true, force: true });
});

describe('Agent wallet tool definitions', () => {
  it('exposes 6 agent-wallet tools (no direct EOA signer)', () => {
    expect(agentWalletTools.map((t) => t.name)).toEqual([
      'chaingpt_agent_wallet_init',
      'chaingpt_agent_wallet_address',
      'chaingpt_agent_wallet_status',
      'chaingpt_agent_wallet_balances',
      'chaingpt_agent_wallet_policy',
      'chaingpt_agent_wallet_serve_ui',
    ]);
  });

  it('no agent-wallet tool exposes a "set policy" or "unlock" surface', () => {
    // Hard test of the threat model: the agent must NEVER have a tool that
    // can modify the policy or read the passphrase. If a future change adds
    // one, this test will catch it.
    for (const t of agentWalletTools) {
      expect(t.name).not.toMatch(/set.*policy|unlock|reveal|export.*key|disable.*killswitch/i);
    }
  });
});

describe('Keystore', () => {
  beforeEach(() => resetState());

  it('init creates an encrypted keystore + readable address', async () => {
    expect(isKeystoreInitialized()).toBe(false);
    const r = await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const t = r.content[0].text;
    expect(t).toContain('initialized');
    expect(t).toMatch(/0x[0-9a-fA-F]{40}/);
    expect(isKeystoreInitialized()).toBe(true);
  });

  it('init refuses to overwrite an existing keystore', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const r = await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    expect(r.content[0].text).toContain('already exists');
  });

  it('address tool returns the public address without needing decryption', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const r = await handleAgentWalletTool('chaingpt_agent_wallet_address', {});
    expect(r.content[0].text).toMatch(/Agent wallet address: 0x[0-9a-fA-F]{40}/);
  });

  it('round-trip: init + loadAccount yields a matching address', () => {
    resetState();
    const { address } = initKeystore();
    const account = loadAccount();
    expect(account.address.toLowerCase()).toBe(address.toLowerCase());
  });

  it('loadAccount with wrong passphrase fails', () => {
    resetState();
    initKeystore();
    const old = process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = 'wrong-passphrase-but-still-long-enough';
    expect(() => loadAccount()).toThrow(/decrypt failed/i);
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = old;
  });

  it('init refuses passphrase shorter than 16 chars', () => {
    resetState();
    const old = process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = 'short';
    expect(() => initKeystore()).toThrow(/at least 16/i);
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = old;
  });

  it('init reports passphrase source = env when the env var is set', () => {
    resetState();
    const r = initKeystore();
    expect(r.passphraseSource).toBe('env');
  });

  it('with keychain disabled AND no env var, init fails closed with a clear message', () => {
    resetState();
    const old = process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    delete process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    // CHAINGPT_DISABLE_KEYCHAIN=1 (set at top) → no keychain backend → must error, never silently open.
    expect(() => initKeystore()).toThrow(/no keystore passphrase available/i);
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = old;
  });
});

describe('Passphrase resolver (agent-secret)', () => {
  it('env var wins and reports source=env', async () => {
    const { resolvePassphrase } = await import('../lib/agent-secret.js');
    const r = resolvePassphrase();
    expect(r.source).toBe('env');
    expect(r.value).toBe(process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE);
  });

  it('detectKeychainBackend returns null when CHAINGPT_DISABLE_KEYCHAIN=1', async () => {
    const { detectKeychainBackend } = await import('../lib/agent-secret.js');
    expect(detectKeychainBackend()).toBeNull();
  });

  it('with no env var and keychain disabled, resolves to source=none (no real keychain access)', async () => {
    const { resolvePassphrase } = await import('../lib/agent-secret.js');
    const old = process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    delete process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE;
    const r = resolvePassphrase();
    expect(r.source).toBe('none');
    expect(r.value).toBeNull();
    process.env.CHAINGPT_AGENT_WALLET_PASSPHRASE = old;
  });
});

describe('Policy gate', () => {
  beforeEach(() => resetState());

  const intent: TxIntent = {
    chainId: 8453,  // Base
    to: '0x1111111111111111111111111111111111111111',
    value: 10n ** 16n,  // 0.01 ETH
    data: '0x',
  };

  it('first-run default refuses every send until explicitly enabled', () => {
    const policy = loadPolicy();
    expect(policy.killSwitch).toBe(true);
    expect(policy.solana?.enabled).toBe(false);
    expect(policy.tron?.enabled).toBe(false);
    expect(checkPolicy(intent, policy).allowed).toBe(false);
  });

  const NO_SPEND = { totalWei: 0n, txCount: 0, ok: true };

  it('explicit balanced preset allows a policy-compliant intent', () => {
    const policy = findTemplate('balanced-defi')!.policy;
    const ok = checkPolicy(
      { chainId: 8453, to: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64', value: 10n ** 16n, data: '0x', memo: 'test', gas: 100_000n },
      policy,
      NO_SPEND,
    );
    expect(ok.allowed).toBe(true);
  });

  it('refuses when maxTxGas is set but no gasLimit was provided (auto-estimation would bypass the cap)', () => {
    const policy = findTemplate('balanced-defi')!.policy; // balanced default sets maxTxGas
    const d = checkPolicy(
      { chainId: 8453, to: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64', value: 10n ** 16n, data: '0x', memo: 'test' },
      policy,
      NO_SPEND,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/gasLimit/i);
  });

  it('velocity cap: refuses when 24h spend + this tx would exceed maxDailySpendWei', () => {
    const policy = findTemplate('balanced-defi')!.policy; // balanced default: maxDailySpendWei = 0.3 ETH
    const d = checkPolicy(
      { chainId: 8453, to: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64', value: 10n ** 16n, data: '0x', memo: 'test', gas: 100_000n },
      policy,
      { totalWei: 295n * 10n ** 15n, txCount: 3, ok: true }, // 0.295 already spent
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/Daily spend cap/i);
  });

  it('velocity cap: refuses when the 24h tx count is exhausted', () => {
    const policy = findTemplate('balanced-defi')!.policy; // balanced default: maxDailyTxCount = 20
    const d = checkPolicy(
      { chainId: 8453, to: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64', value: 10n ** 16n, data: '0x', memo: 'test', gas: 100_000n },
      policy,
      { totalWei: 0n, txCount: 20, ok: true },
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/tx-count cap/i);
  });

  it('velocity cap: fails CLOSED when spend stats are missing or the ledger is unreadable', () => {
    const policy = findTemplate('balanced-defi')!.policy;
    const intent2 = { chainId: 8453, to: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64', value: 10n ** 16n, data: '0x', memo: 'test', gas: 100_000n };
    const noStats = checkPolicy(intent2, policy);
    expect(noStats.allowed).toBe(false);
    expect(noStats.reason).toMatch(/fail closed/i);
    const badLedger = checkPolicy(intent2, policy, { totalWei: 0n, txCount: 0, ok: false });
    expect(badLedger.allowed).toBe(false);
    expect(badLedger.reason).toMatch(/ledger/i);
  });

  it('a policy file missing killSwitch falls back to FAIL-CLOSED, not the balanced default', () => {
    writeFileSync(process.env.CHAINGPT_AGENT_POLICY_FILE!, JSON.stringify({ version: 1, allowedChains: [8453] }));
    const policy = loadPolicy();
    expect(policy.killSwitch).toBe(true); // corrupt → fail closed
    expect(checkPolicy(intent, policy).allowed).toBe(false);
  });

  it('allows when killSwitch off and intent matches', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({ version: 1, killSwitch: false, allowedChains: [8453] }),
    );
    const decision = checkPolicy(intent, loadPolicy());
    expect(decision.allowed).toBe(true);
  });

  it('refuses when chain not in allowedChains', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({ version: 1, killSwitch: false, allowedChains: [1] }), // only Ethereum
    );
    const decision = checkPolicy(intent, loadPolicy()); // intent is on Base (8453)
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/Chain 8453/);
  });

  it('refuses when to-address not in allowedToAddresses', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({
        version: 1,
        killSwitch: false,
        allowedToAddresses: ['0x2222222222222222222222222222222222222222'],
      }),
    );
    const decision = checkPolicy(intent, loadPolicy());
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/not in allowedToAddresses/);
  });

  it('blockedToAddresses wins over allowedToAddresses', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({
        version: 1,
        killSwitch: false,
        allowedToAddresses: [intent.to],
        blockedToAddresses: [intent.to],
      }),
    );
    const decision = checkPolicy(intent, loadPolicy());
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/blockedToAddresses/);
  });

  it('refuses when value exceeds maxTxValueWei', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({
        version: 1,
        killSwitch: false,
        maxTxValueWei: '1000000000000000', // 0.001 ETH
      }),
    );
    const decision = checkPolicy(intent, loadPolicy()); // intent value is 0.01 ETH
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/exceeds maxTxValueWei/);
  });

  it('refuses when function selector is blocked', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({
        version: 1,
        killSwitch: false,
        blockedSelectors: ['0xa9059cbb'], // ERC-20 transfer
      }),
    );
    const decision = checkPolicy(
      { ...intent, data: '0xa9059cbb000000000000000000000000aaaa' },
      loadPolicy(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/Function selector/);
  });

  it('refuses when memo required but missing', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({ version: 1, killSwitch: false, requireMemo: true }),
    );
    const decision = checkPolicy(intent, loadPolicy());
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toMatch(/memo/i);
  });

  it('allows when memo required and provided', () => {
    writeFileSync(
      process.env.CHAINGPT_AGENT_POLICY_FILE!,
      JSON.stringify({ version: 1, killSwitch: false, requireMemo: true }),
    );
    const decision = checkPolicy({ ...intent, memo: 'auto-rebalance run 42' }, loadPolicy());
    expect(decision.allowed).toBe(true);
  });
});

describe('Policy validation (admin UI input)', () => {
  beforeEach(() => resetState());

  it('accepts a minimal valid policy', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false });
    expect(r.ok).toBe(true);
    expect(r.policy!.killSwitch).toBe(false);
    expect(r.policy!.updatedAt).toMatch(/\d{4}-\d{2}-\d{2}T/); // server-set
  });

  it('rejects unknown fields', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, weirdField: 1 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Unknown.*weirdField/);
  });

  it('rejects bad chain id types', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, allowedChains: ['1', 2.5] as any });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/allowedChains/);
  });

  it('rejects malformed addresses in allowedToAddresses', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, allowedToAddresses: ['not-an-address'] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/allowedToAddresses/);
  });

  it('rejects malformed function selectors', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, blockedSelectors: ['transfer'] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/blockedSelectors/);
  });

  it('rejects non-integer maxTxValueWei', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, maxTxValueWei: 'one ether' });
    expect(r.ok).toBe(false);
  });

  it('savePolicy writes atomically + backs up the previous file', async () => {
    const { savePolicy, loadPolicy } = await import('../lib/agent-policy.js');
    const { writeFileSync, existsSync, readFileSync, statSync } = await import('node:fs');
    // Seed an initial file with 0600 perms (mimicking a real save)
    writeFileSync(process.env.CHAINGPT_AGENT_POLICY_FILE!, JSON.stringify({ version: 1, killSwitch: true, notes: 'original' }), { mode: 0o600 });
    expect(loadPolicy().notes).toBe('original');
    // Save new
    const newPolicy = { version: 1 as const, killSwitch: false, notes: 'updated', updatedAt: new Date().toISOString() };
    const { digest, path } = savePolicy(newPolicy);
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    expect(loadPolicy().killSwitch).toBe(false);
    expect(loadPolicy().notes).toBe('updated');
    // Backup exists
    expect(existsSync(path + '.bak')).toBe(true);
    const bak = JSON.parse(readFileSync(path + '.bak', 'utf8'));
    expect(bak.notes).toBe('original');
    // SECURITY: backup must NOT leak to 0644 (the prior copyFileSync behavior)
    const mode = statSync(path + '.bak').mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('Unrestricted mode + custom chains + blue chips', () => {
  beforeEach(() => resetState());

  it('unrestricted=true bypasses every check except killSwitch', async () => {
    const { checkPolicy } = await import('../lib/agent-policy.js');
    const intent = {
      chainId: 999999,  // not in any allowedChains
      to: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      value: 10n ** 30n,  // absurd amount
      data: '0xa9059cbb000000000000000000000000aaaa',
    };
    // killSwitch off + unrestricted on → allowed
    const allowed = checkPolicy(intent, {
      version: 1, killSwitch: false, unrestricted: true,
      allowedChains: [1], maxTxValueWei: '100',
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.reason).toMatch(/unrestricted/i);

    // killSwitch on + unrestricted on → kill switch wins (refused)
    const blocked = checkPolicy(intent, {
      version: 1, killSwitch: true, unrestricted: true,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toMatch(/kill switch/i);
  });

  it('validatePolicyInput accepts unrestricted', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, unrestricted: true });
    expect(r.ok).toBe(true);
    expect(r.policy!.unrestricted).toBe(true);
  });

  it('validatePolicyInput rejects non-boolean unrestricted', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    const r = validatePolicyInput({ version: 1, killSwitch: false, unrestricted: 'yes' as any });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/unrestricted/);
  });

  it('"unrestricted" template exists with the expected fields', async () => {
    const { findTemplate } = await import('../lib/agent-policy-templates.js');
    const t = findTemplate('unrestricted');
    expect(t).toBeDefined();
    expect(t!.policy.unrestricted).toBe(true);
    expect(t!.policy.killSwitch).toBe(false);
  });

  it('custom chains: add then resolve', async () => {
    process.env.CHAINGPT_CUSTOM_CHAINS_FILE = process.env.CHAINGPT_AGENT_POLICY_FILE!.replace(/policy\.json$/, 'custom-chains.json');
    const { addCustomChain, resolveChainWithCustom } = await import('../lib/agent-custom-chains.js');
    const r = addCustomChain({
      slug: 'zora',
      chainId: 7777777,
      name: 'Zora Network',
      native: 'ETH',
      rpcUrl: 'https://rpc.zora.energy',
      explorer: 'https://explorer.zora.energy',
    });
    expect(r.ok).toBe(true);
    const resolved = resolveChainWithCustom('zora');
    expect(resolved?.chainId).toBe(7777777);
    expect(resolved?.name).toBe('Zora Network');
    // Cleanup
    try { (await import('node:fs')).rmSync(process.env.CHAINGPT_CUSTOM_CHAINS_FILE!, { force: true }); } catch {}
  });

  it('custom chains rejects invalid input', async () => {
    process.env.CHAINGPT_CUSTOM_CHAINS_FILE = process.env.CHAINGPT_AGENT_POLICY_FILE!.replace(/policy\.json$/, 'custom-chains.json');
    const { addCustomChain } = await import('../lib/agent-custom-chains.js');
    // Bad slug
    expect(addCustomChain({ slug: 'BadSlug!', chainId: 999, name: 'X', native: 'X', rpcUrl: 'https://x' }).ok).toBe(false);
    // Slug collision with built-in
    expect(addCustomChain({ slug: 'ethereum', chainId: 999, name: 'X', native: 'X', rpcUrl: 'https://x' }).ok).toBe(false);
    // chainId collision with built-in
    expect(addCustomChain({ slug: 'unique', chainId: 1, name: 'X', native: 'X', rpcUrl: 'https://x' }).ok).toBe(false);
    // Bad RPC URL
    expect(addCustomChain({ slug: 'unique', chainId: 999, name: 'X', native: 'X', rpcUrl: 'ftp://x' }).ok).toBe(false);
    try { (await import('node:fs')).rmSync(process.env.CHAINGPT_CUSTOM_CHAINS_FILE!, { force: true }); } catch {}
  });

  it('tracked-token dedup is case-insensitive on chain key', async () => {
    process.env.CHAINGPT_TRACKED_TOKENS_FILE = process.env.CHAINGPT_AGENT_POLICY_FILE!.replace(/policy\.json$/, 'tracked-tokens.json');
    const { addTrackedToken, removeTrackedToken, loadTrackedTokens } = await import('../lib/agent-tokens.js');
    addTrackedToken({
      chain: 'Base',  // mixed case
      address: '0xa0B86991C6218B36C1d19d4A2e9Eb0CE3606EB48',  // mixed case
      symbol: 'USDC',
      decimals: 6,
    });
    // Add same token with different casing — must reject as duplicate
    expect(() => addTrackedToken({
      chain: 'base',
      address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      symbol: 'USDC',
      decimals: 6,
    })).toThrow(/already tracked/i);
    // Remove with yet another casing — must still find + remove it
    const after = removeTrackedToken('BASE', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
    expect(after.length).toBe(0);
    try { (await import('node:fs')).rmSync(process.env.CHAINGPT_TRACKED_TOKENS_FILE!, { force: true }); } catch {}
  });

  it('blue-chip registry contains expected mainnet entries', async () => {
    const { BLUE_CHIPS, getBlueChipsForChain } = await import('../lib/agent-blue-chips.js');
    expect(BLUE_CHIPS.ethereum.find((t) => t.symbol === 'USDC')).toBeDefined();
    expect(BLUE_CHIPS.base.find((t) => t.symbol === 'WETH')).toBeDefined();
    expect(BLUE_CHIPS.arbitrum.find((t) => t.symbol === 'ARB')).toBeDefined();
    // Spam-defense: every address must be 0x + 40 hex (no nonsense entries)
    for (const tokens of Object.values(BLUE_CHIPS)) {
      for (const t of tokens) {
        expect(t.address).toMatch(/^0x[0-9a-f]{40}$/);
        expect(t.decimals).toBeGreaterThanOrEqual(0);
        expect(t.decimals).toBeLessThanOrEqual(36);
      }
    }
    expect(getBlueChipsForChain('ethereum').length).toBeGreaterThan(0);
    expect(getBlueChipsForChain('nonexistent')).toEqual([]);
  });
});

describe('Admin dashboard HTTP endpoints', () => {
  // These tests start the actual UI server and hit it via fetch().
  // Each test uses a fresh port to avoid collisions.
  const PORT = 18790;

  beforeEach(() => resetState());
  // Guaranteed teardown — a test that fails early would otherwise leave the
  // UI server bound to its port and cascade-fail subsequent tests.
  afterEach(() => _stopUiForTests());

  it('GET / shows login form when not authed', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const r = await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT, chains: ['ethereum'] });
    expect(r.content[0].text).toContain('admin dashboard running');
    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Admin login');
    expect(html).toContain('Paste admin token');
    _stopUiForTests();
  });

  it('POST /api/policy rejects unauthed', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 1, chains: ['ethereum'] });
    const res = await fetch(`http://127.0.0.1:${PORT + 1}/api/policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${PORT + 1}` },
      body: 'policy=' + encodeURIComponent(JSON.stringify({ version: 1, killSwitch: false })),
    });
    expect(res.status).toBe(401);
    _stopUiForTests();
  });

  it('full flow: login → edit policy → confirm kill-switch flip', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const startResult = await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', {
      port: PORT + 2,
      chains: ['ethereum'],
    });
    // The admin token is never in the tool result (model context); the human reads the 0600 file.
    const { readFileSync, statSync } = await import('node:fs');
    const tokenFile = join(TMP, '.admin-token');
    const token = readFileSync(tokenFile, 'utf8').trim();
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    expect(startResult.content[0].text).not.toContain(token);
    expect(startResult.content[0].text).not.toMatch(/[0-9a-f]{48}/);
    expect(startResult.content[0].text).toContain(tokenFile);
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600);

    const base = `http://127.0.0.1:${PORT + 2}`;

    // 1. Login with wrong token → 401
    const badLogin = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: `token=${'0'.repeat(48)}`,
      redirect: 'manual',
    });
    expect(badLogin.status).toBe(401);

    // 2. Login with correct token → 302 + session cookie
    const goodLogin = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: `token=${token}`,
      redirect: 'manual',
    });
    expect(goodLogin.status).toBe(302);
    const cookieHeader = goodLogin.headers.get('set-cookie');
    expect(cookieHeader).toMatch(/cg_admin_sid=[a-f0-9]+/);
    const sid = cookieHeader!.match(/cg_admin_sid=([a-f0-9]+)/)![1];

    // 3. GET /dashboard with cookie → 200
    const dash = await fetch(`${base}/dashboard`, { headers: { cookie: `cg_admin_sid=${sid}` } });
    expect(dash.status).toBe(200);
    const dashHtml = await dash.text();
    expect(dashHtml).toContain('Form editor');
    expect(dashHtml).toContain('Quick templates');
    expect(dashHtml).toContain('tab-assets');

    // 4. POST /api/policy with valid policy → 200 + persisted
    const editRes = await fetch(`${base}/api/policy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: base,
      },
      body: 'policy=' + encodeURIComponent(JSON.stringify({
        version: 1,
        killSwitch: false,
        allowedChains: [8453],
        maxTxValueWei: '100000000000000000',
      })),
    });
    expect(editRes.status).toBe(200);
    const html = await editRes.text();
    expect(html).toContain('Saved');

    // 5. Confirm the on-disk policy reflects the change
    const { loadPolicy } = await import('../lib/agent-policy.js');
    const persisted = loadPolicy();
    expect(persisted.killSwitch).toBe(false);
    expect(persisted.allowedChains).toEqual([8453]);
    expect(persisted.maxTxValueWei).toBe('100000000000000000');

    // 6. POST /api/killswitch set=on → kill switch flips
    const kill = await fetch(`${base}/api/killswitch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: base,
      },
      body: 'set=on',
    });
    expect(kill.status).toBe(200);
    expect(loadPolicy().killSwitch).toBe(true);

    // 7. POST /api/policy with INVALID policy → 400 + on-disk unchanged
    const beforeBad = loadPolicy();
    const bad = await fetch(`${base}/api/policy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: base,
      },
      body: 'policy=' + encodeURIComponent(JSON.stringify({ version: 1, killSwitch: false, weirdField: 'x' })),
    });
    expect(bad.status).toBe(400);
    expect((await bad.text())).toContain('Policy rejected');
    const afterBad = loadPolicy();
    expect(JSON.stringify(beforeBad)).toBe(JSON.stringify(afterBad));

    // 8. POST /api/policy with mismatched Origin → 403 (CSRF defense)
    const csrf = await fetch(`${base}/api/policy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: 'http://evil.example.com',
      },
      body: 'policy=' + encodeURIComponent(JSON.stringify({ version: 1, killSwitch: true })),
    });
    expect(csrf.status).toBe(403);

    // 8b. POST /api/policy/template applies a preset
    const tmplRes = await fetch(`${base}/api/policy/template`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: base,
      },
      body: 'template=dca-base',
    });
    expect(tmplRes.status).toBe(200);
    expect(await tmplRes.text()).toContain('DCA bot');
    const { loadPolicy: loadPolicy2 } = await import('../lib/agent-policy.js');
    const dcaPolicy = loadPolicy2();
    expect(dcaPolicy.allowedChains).toEqual([8453]);
    expect(dcaPolicy.requireMemo).toBe(true);

    // 8c. POST /api/policy/template with unknown id → error flash
    const badTmpl = await fetch(`${base}/api/policy/template`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `cg_admin_sid=${sid}`,
        origin: base,
      },
      body: 'template=does-not-exist',
    });
    expect(badTmpl.status).toBe(400);
    expect(await badTmpl.text()).toContain('Unknown template');

    // 8d. GET /api/templates returns the list
    const templatesRes = await fetch(`${base}/api/templates`, { headers: { cookie: `cg_admin_sid=${sid}` } });
    expect(templatesRes.status).toBe(200);
    const templates = await templatesRes.json();
    expect(Array.isArray(templates)).toBe(true);
    expect(templates.length).toBeGreaterThanOrEqual(6);
    expect(templates.find((t: any) => t.id === 'dca-base')).toBeDefined();

    // 8e. GET /api/activity returns empty array initially
    const actRes = await fetch(`${base}/api/activity`, { headers: { cookie: `cg_admin_sid=${sid}` } });
    expect(actRes.status).toBe(200);
    expect(await actRes.json()).toEqual([]);

    // 9. Logout invalidates the session — after, GET /dashboard returns the login page (200)
    //    and POST /api/policy returns 401 (no session)
    //    Another site can do neither: a link to /logout, or a form sent from there, leaves the session alone.
    const signedIn = { cookie: `cg_admin_sid=${sid}` };
    await fetch(`${base}/logout`, { headers: signedIn, redirect: 'manual' });
    const foreign = await fetch(`${base}/logout`, { method: 'POST', headers: { ...signedIn, origin: 'http://other.example' }, redirect: 'manual' });
    expect(foreign.status).toBe(403);
    expect((await fetch(`${base}/api/templates`, { headers: signedIn })).status).toBe(200);
    const out = await fetch(`${base}/logout`, { method: 'POST', headers: { ...signedIn, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: `csrf=${await signOutTokenOf(base, sid)}`, redirect: 'manual' });
    expect(out.status).toBe(302);
    const afterLogoutDash = await fetch(`${base}/dashboard`, { headers: { cookie: `cg_admin_sid=${sid}` } });
    expect(afterLogoutDash.status).toBe(200);
    expect(await afterLogoutDash.text()).toContain('Admin login');
    const afterLogoutPost = await fetch(`${base}/api/policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `cg_admin_sid=${sid}`, origin: base },
      body: 'policy=' + encodeURIComponent(JSON.stringify({ version: 1, killSwitch: false })),
    });
    expect(afterLogoutPost.status).toBe(401);

    _stopUiForTests();
  }, 20_000);

  it('serve_ui refuses a port nobody could open, and still starts afterwards', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    for (const port of [0, -1, 1.5, 65536, 'abc'])
      expect((await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port })).content[0].text, String(port)).toContain('port must be');
    const r = await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 9, chains: ['ethereum'] });
    expect(r.content[0].text).toContain(`http://127.0.0.1:${PORT + 9}/`);
    _stopUiForTests();
  });

  it('a second serve_ui call leaves the running dashboard, its admin token and sessions alone', async () => {
    const { readFileSync } = await import('node:fs');
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 7, chains: ['ethereum'] });
    const tokenFile = join(TMP, '.admin-token');
    const token = readFileSync(tokenFile, 'utf8').trim();
    const base = `http://127.0.0.1:${PORT + 7}`;
    const sid = await adminLogin(base);

    const again = await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 8, chains: ['ethereum'] });
    expect(again.content[0].text).toContain('already running');
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(token);
    // The login page is also a 200, so check the session still opens the dashboard itself.
    const dash = await fetch(`${base}/dashboard`, { headers: { cookie: `cg_admin_sid=${sid}` } });
    expect(dash.status).toBe(200);
    expect(await dash.text()).not.toContain('Admin login');
    await expect(fetch(`http://127.0.0.1:${PORT + 8}/`)).rejects.toThrow();
  });

  it('serve_ui re-tightens a loosened token file and refuses to start when it cannot write one', async () => {
    const { chmodSync, statSync, mkdirSync } = await import('node:fs');
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    const tokenFile = join(TMP, '.admin-token');
    writeFileSync(tokenFile, 'stale');
    chmodSync(tokenFile, 0o644);
    await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 4, chains: ['ethereum'] });
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
    _stopUiForTests();

    // A symlink planted at the token path is replaced, never followed.
    const { symlinkSync, lstatSync, readFileSync: rf } = await import('node:fs');
    const decoy = join(TMP, 'decoy-in-project.txt');
    writeFileSync(decoy, 'untouched');
    rmSync(tokenFile, { force: true });
    symlinkSync(decoy, tokenFile);
    await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 6, chains: ['ethereum'] });
    expect(lstatSync(tokenFile).isSymbolicLink()).toBe(false);
    expect(rf(decoy, 'utf8')).toBe('untouched');
    _stopUiForTests();

    // Unwritable token path (a directory) → no dashboard, no token anywhere.
    const blocked = join(TMP, 'token-is-a-dir');
    mkdirSync(blocked, { recursive: true });
    process.env.CHAINGPT_ADMIN_TOKEN_FILE = blocked;
    try {
      const r = await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 5, chains: ['ethereum'] });
      expect(r.content[0].text).toMatch(/^Agent wallet error: .*Dashboard not started/);
      await expect(fetch(`http://127.0.0.1:${PORT + 5}/`)).rejects.toThrow();
    } finally {
      delete process.env.CHAINGPT_ADMIN_TOKEN_FILE;
    }
  });

  it('form-editor save keeps policy fields the form does not render (daily caps, chain sections)', async () => {
    await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
    await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port: PORT + 3, chains: ['ethereum'] });
    const base = `http://127.0.0.1:${PORT + 3}`;
    const sid = await adminLogin(base);
    const post = (body: string) => fetch(`${base}/api/policy`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `cg_admin_sid=${sid}`, origin: base },
      body,
    });

    // Admin sets daily caps + a Tron section through the raw JSON editor (full replace).
    const full = {
      version: 1, killSwitch: false, allowedChains: [1], maxTxValueWei: '100000000000000000',
      maxDailySpendWei: '300000000000000000', maxDailyTxCount: 3,
      tron: { enabled: true, maxTxSun: '1000000', maxDailySpendSun: '5000000' },
    };
    expect((await post('policy=' + encodeURIComponent(JSON.stringify(full)))).status).toBe(200);
    const before = loadPolicy();
    expect(before.maxDailySpendWei).toBe('300000000000000000');

    // Form editor save (what the browser sends): only the form's fields, plus mode=form.
    const formPolicy = {
      version: 1, killSwitch: false, unrestricted: false, allowedChains: [1], allowedToAddresses: [],
      blockedToAddresses: [], maxTxValueWei: '100000000000000000', maxTxGas: '1000000',
      blockedSelectors: [], requireMemo: false, notes: 'notes-only edit',
    };
    const { policyDigest } = await import('../lib/agent-policy.js');
    const formSave = (p: object, digest = policyDigest(loadPolicy())) =>
      post('policy=' + encodeURIComponent(JSON.stringify(p)) + '&mode=form&baseDigest=' + digest);
    const res = await formSave(formPolicy);
    expect(res.status).toBe(200);
    const after = loadPolicy();
    expect(after.notes).toBe('notes-only edit');
    expect(after.maxDailySpendWei).toBe('300000000000000000');
    expect(after.maxDailyTxCount).toBe(3);
    expect(after.tron).toEqual(before.tron);

    // A form save cannot smuggle non-form fields (e.g. raise the daily caps).
    const smuggled = { ...formPolicy, maxDailySpendWei: '1000000000000000000000', maxDailyTxCount: 1000 };
    expect((await formSave(smuggled)).status).toBe(200);
    expect(loadPolicy().maxDailySpendWei).toBe('300000000000000000');
    expect(loadPolicy().maxDailyTxCount).toBe(3);

    // A stale tab (page loaded before the kill switch was engaged) cannot switch it back off.
    const staleDigest = policyDigest(loadPolicy());
    await fetch(`${base}/api/killswitch`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `cg_admin_sid=${sid}`, origin: base },
      body: 'set=on',
    });
    const stale = await formSave({ ...formPolicy, killSwitch: false }, staleDigest);
    expect(stale.status).toBe(400);
    expect(await stale.text()).toContain('Policy changed since this page loaded');
    expect(loadPolicy().killSwitch).toBe(true);

    // The served page's form handler marks its submission as mode=form.
    const dash = await (await fetch(`${base}/dashboard`, { headers: { cookie: `cg_admin_sid=${sid}` } })).text();
    expect(dash).toContain("m.name = 'mode'; m.value = 'form'");
    expect(dash).toContain("d.name = 'baseDigest'");
  }, 20_000);

  describe('sign-out', () => {
    let port = PORT + 10, base = '', cookie = '', csrf = '';
    // node:http sends exactly these headers; fetch may add or drop an Origin or Referer of its own.
    // The right token goes along unless a test says otherwise, so each test meets only the protection it names.
    const send = (method: string, path: string, headers: Record<string, string> = {}, body = `csrf=${csrf}`) => new Promise<number>((done, failed) => {
      const h = { ...headers, cookie: `cg_admin_sid=${cookie}`, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length) };
      request(base + path, { method, headers: h }, (r) => { r.resume(); done(r.statusCode!); }).on('error', failed).end(body);
    });
    const signedIn = async () => (await send('GET', '/api/templates')) === 200;
    beforeEach(async () => {
      port += 1; base = `http://127.0.0.1:${port}`;
      await handleAgentWalletTool('chaingpt_agent_wallet_init', {});
      await handleAgentWalletTool('chaingpt_agent_wallet_serve_ui', { port, chains: ['ethereum'] });
      cookie = await adminLogin(base);
      csrf = await signOutTokenOf(base, cookie);
      expect(await signedIn()).toBe(true);
    }, 20_000);

    it("works from the dashboard's own page, also when only a Referer is sent", async () => {
      expect(await send('POST', '/logout', { origin: base })).toBe(302);
      expect(await signedIn()).toBe(false);
      cookie = await adminLogin(base);
      csrf = await signOutTokenOf(base, cookie);
      expect(await send('POST', '/logout', { referer: `${base}/dashboard` })).toBe(302);
      expect(await signedIn()).toBe(false);
    });

    it('is refused without an Origin, unless the Referer is a page of this dashboard', async () => {
      for (const referer of ['', 'http://other.example/', `http://other.example/?${base}/`, `${base}.other.example/`, `${base}0/`, base.replace('http:', 'https:') + '/'])
        expect(await send('POST', '/logout', referer ? { referer } : {}), referer || 'neither header').toBe(403);
      expect(await signedIn()).toBe(true);
    });

    it('is refused for the origin "null", whatever the Referer says', async () => {
      expect(await send('POST', '/logout', { origin: 'null' })).toBe(403);
      expect(await send('POST', '/logout', { origin: 'null', referer: `${base}/dashboard` })).toBe(403);
      expect(await signedIn()).toBe(true);
    });

    it('is refused for every origin that is not exactly this one', async () => {
      for (const origin of ['http://other.example', `${base}.other.example`, `${base}0`, 'http://127.0.0.1', base.replace('http:', 'https:')])
        expect(await send('POST', '/logout', { origin, referer: `${base}/dashboard` }), origin).toBe(403);
      expect(await signedIn()).toBe(true);
    });

    it('is refused without the token, with a wrong one, and with the one from another session', async () => {
      const first = { cookie, csrf };
      cookie = await adminLogin(base);
      const other = await signOutTokenOf(base, cookie);
      expect(other).not.toBe(first.csrf);
      cookie = first.cookie;
      for (const [label, body] of [['no body', ''], ['empty', 'csrf='], ['wrong', `csrf=${'0'.repeat(64)}`], ['cut short', `csrf=${csrf.slice(0, -1)}`], ['another session', `csrf=${other}`]])
        expect(await send('POST', '/logout', { origin: base }, body), label).toBe(403);
      expect(await signedIn()).toBe(true);
      expect(await send('POST', '/logout', { origin: base })).toBe(302); // its own still works
    }, 20_000);

    it("happens by POST only, even with the dashboard's own origin", async () => {
      for (const method of ['GET', 'HEAD', 'PUT', 'DELETE']) {
        await send(method, '/logout', { origin: base });
        expect(await signedIn(), method).toBe(true);
      }
    });

    it('the session cookie is not sent along from other sites', async () => {
      expect(await signIn(base)).toMatch(/^cg_admin_sid=[a-f0-9]+; HttpOnly; SameSite=Strict;/);
    });
  });
});

/** The token in the dashboard's two sign-out forms. */
async function signOutTokenOf(base: string, sid: string): Promise<string> {
  const page = await (await fetch(`${base}/dashboard`, { headers: { cookie: `cg_admin_sid=${sid}` } })).text();
  const found = [...page.matchAll(/action="\/logout"><input type="hidden" name="csrf" value="([a-f0-9]{64})"/g)].map((m) => m[1]);
  expect(found).toHaveLength(2);
  expect(found[0]).toBe(found[1]);
  expect(page).not.toContain(sid);
  return found[0];
}

/** Log in to the admin dashboard with the token from its 0600 file (the human-side path). */
async function adminLogin(base: string): Promise<string> {
  return (await signIn(base)).match(/cg_admin_sid=([a-f0-9]+)/)![1];
}
async function signIn(base: string): Promise<string> {
  const { readFileSync } = await import('node:fs');
  const token = readFileSync(process.env.CHAINGPT_ADMIN_TOKEN_FILE || join(TMP, '.admin-token'), 'utf8').trim();
  const r = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: `token=${token}`,
    redirect: 'manual',
  });
  expect(r.status).toBe(302);
  return r.headers.get('set-cookie')!;
}
