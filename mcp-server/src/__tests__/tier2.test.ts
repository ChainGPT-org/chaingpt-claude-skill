/**
 * Tier-2 deploy-tool tests.
 *
 * Validates tool definitions, the mainnet safety gate, and a real solc
 * compilation round-trip. Heavy paths (estimate / build_tx) require a live
 * RPC and are tested in CI only when SMOKE=1 is set in the env.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

import './_setup.js';

import { deployTools, handleDeployTool } from '../tools/deploy.js';
import { compileSolidity, MAX_SOURCE_BYTES } from '../lib/solc.js';

describe('Tier-2 tool definitions', () => {
  it('exposes 5 deploy tools', () => {
    const names = deployTools.map((t) => t.name);
    expect(names).toEqual([
      'chaingpt_deploy_compile',
      'chaingpt_deploy_estimate',
      'chaingpt_deploy_build_tx',
      'chaingpt_deploy_verify',
      'chaingpt_deploy_verify_status',
    ]);
  });

  it('build_tx schema includes the acknowledgeMainnet safety flag', () => {
    const t = deployTools.find((t) => t.name === 'chaingpt_deploy_build_tx')!;
    const props = (t.inputSchema as any).properties;
    expect(props.acknowledgeMainnet).toBeDefined();
    expect(props.acknowledgeMainnet.type).toBe('boolean');
  });

  it('every deploy tool declares object schema and a non-trivial description', () => {
    for (const t of deployTools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.description!.length).toBeGreaterThan(50);
    }
  });

  it('mainnet networks are in the network enum and listed before testnets', () => {
    const t = deployTools.find((t) => t.name === 'chaingpt_deploy_build_tx')!;
    const networkEnum = (t.inputSchema as any).properties.network.enum as string[];
    // Mainnets first (sanity)
    expect(networkEnum[0]).toBe('ethereum');
    expect(networkEnum).toContain('ethereum');
    expect(networkEnum).toContain('base');
    expect(networkEnum).toContain('sepolia');
    expect(networkEnum).toContain('base-sepolia');
  });
});

describe('Tier-2 mainnet safety gate', () => {
  it('refuses chaingpt_deploy_build_tx without acknowledgeMainnet on a mainnet', async () => {
    const result = await handleDeployTool('chaingpt_deploy_build_tx', {
      bytecode: '0x6080604052348015600f57600080fd5b50603f80601d6000396000f3fe6080604052600080fdfea2',
      network: 'ethereum',
    });
    expect(result.content[0].text).toContain('Mainnet deploy refused');
    expect(result.content[0].text).toContain('acknowledgeMainnet');
  });

  it('does NOT refuse on a testnet network', async () => {
    // We mock fetch so we don't actually hit Sepolia
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'mocked' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const result = await handleDeployTool('chaingpt_deploy_build_tx', {
      bytecode: '0x6080604052348015',
      network: 'sepolia',
    });
    // Either succeeds or fails with the mocked RPC error — but NEVER the mainnet-refusal copy.
    expect(result.content[0].text).not.toContain('Mainnet deploy refused');
    vi.restoreAllMocks();
  });
});

describe('Tier-2 audit-before-mainnet-deploy binding', () => {
  const BYTECODE = '0x6080604052348015600f57600080fd5b50603f80601d6000396000f3fe6080604052600080fdfea2';
  const SOURCE = 'contract A {}';

  it('refuses a mainnet build for bytecode not compiled here from audited source', async () => {
    const r = await handleDeployTool('chaingpt_deploy_build_tx', { bytecode: BYTECODE, network: 'ethereum', acknowledgeMainnet: true });
    expect(r.content[0].text).toContain('not compiled here from source audited in this session');
  });

  it('accepts audited bytecode, and unaudited only with acknowledgeUnaudited', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'mocked' } }),
      { status: 200, headers: { 'content-type': 'application/json' } }));
    const other = BYTECODE + '00';
    const forced = await handleDeployTool('chaingpt_deploy_build_tx', { bytecode: other, network: 'ethereum', acknowledgeMainnet: true, acknowledgeUnaudited: true });
    expect(forced.content[0].text).not.toContain('not compiled here from source audited');

    const { recordAudit, recordCompile, bytecodeAudited } = await import('../lib/audit-receipts.js');
    recordCompile(SOURCE, BYTECODE);
    expect(bytecodeAudited(BYTECODE)).toBe(false); // compiled but not audited
    recordAudit(SOURCE + '\n');                     // whitespace-trimmed match
    expect(bytecodeAudited(BYTECODE.toUpperCase().replace('0X', '0x'))).toBe(true);
    const ok = await handleDeployTool('chaingpt_deploy_build_tx', { bytecode: BYTECODE, network: 'ethereum', acknowledgeMainnet: true });
    expect(ok.content[0].text).not.toContain('not compiled here from source audited');
    expect(ok.content[0].text).toContain('Gas estimate failed'); // reached the RPC step: the gate let it through
    vi.restoreAllMocks();
  });
});

describe('Tier-2 compile path (real solc)', () => {
  it('compiles a minimal contract and returns bytecode + ABI', async () => {
    const source = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract Hello {
    string public greeting = "hi";
    function setGreeting(string memory g) external { greeting = g; }
}`;
    const result = await handleDeployTool('chaingpt_deploy_compile', { source });
    const text = result.content[0].text;
    expect(text).toContain('Hello');
    expect(text).toContain('Bytecode size:');
    expect(text).toMatch(/0x[0-9a-f]+/);
    expect(text).toContain('abi');
  });

  it('reports compilation errors clearly', async () => {
    const broken = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract Broken {
    function bad() external { not_a_real_thing(); }
}`;
    await expect(handleDeployTool('chaingpt_deploy_compile', { source: broken })).rejects.toThrow(/Solidity compilation failed/);
  });

  it('refuses oversized source and invalid optimizer runs before the compiler starts', async () => {
    await expect(compileSolidity('/'.repeat(MAX_SOURCE_BYTES + 1))).rejects.toThrow(/larger than/);
    for (const optimizerRuns of [-1, 1.5, 2 ** 32, NaN, '200' as unknown as number])
      await expect(compileSolidity('contract A {}', { optimizerRuns }), String(optimizerRuns)).rejects.toThrow(/optimizerRuns must be/);
  });

  it('leaves the server free while compiling, and stops a compiler that takes too long', async () => {
    const source = '// SPDX-License-Identifier: MIT\npragma solidity ^0.8.20;\ncontract A { uint256 public a; }';
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 5);
    try { expect((await compileSolidity(source)).contractName).toBe('A'); } finally { clearInterval(timer); }
    expect(ticks).toBeGreaterThan(3);
    await expect(compileSolidity(source, { timeoutMs: 1 })).rejects.toThrow(/stopped after/);
  });

  it('stops a compiler that needs more memory than it may have', async () => {
    const source = '// SPDX-License-Identifier: MIT\npragma solidity ^0.8.20;\ncontract A { uint256 public a; }';
    await expect(compileSolidity(source, { maxMemoryPages: 16 })).rejects.toThrow(/too much memory/); // 1 MiB
    expect((await compileSolidity(source)).contractName).toBe('A');
  });

  it('runs one compiler at a time, and a failed one does not hold up the next', async () => {
    const source = (name: string) => `// SPDX-License-Identifier: MIT\npragma solidity ^0.8.20;\ncontract ${name} { uint256 public a; }`;
    let most = 0;
    const timer = setInterval(() => { most = Math.max(most, process.getActiveResourcesInfo().filter((r) => r === 'ProcessWrap').length); }, 5);
    try {
      const [bad, b, c] = await Promise.allSettled([compileSolidity('contract {'), compileSolidity(source('B')), compileSolidity(source('C'))]);
      expect(bad.status).toBe('rejected');
      expect([b, c].map((r) => r.status === 'fulfilled' && r.value.contractName)).toEqual(['B', 'C']);
    } finally { clearInterval(timer); }
    expect(most).toBe(1);
  });
});
