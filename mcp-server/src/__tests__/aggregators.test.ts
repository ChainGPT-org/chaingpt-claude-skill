/**
 * Aggregator tool tests — 1inch v6 + CoW Protocol.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import './_setup.js';

import { aggregatorTools, handleAggregatorTool, checkOneInchSwap } from '../tools/aggregators.js';
import { dexTools, handleDexTool } from '../tools/dex.js';
import { bridgeTools, handleBridgeTool } from '../tools/bridge.js';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters } from 'viem';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { market, pool } from './_market.js';

// The 1inch v6 AggregationRouterV6 swap(); its selector is 0x07ed2379 on every chain.
const SWAP_ABI = parseAbi(['function swap(address executor, (address srcToken, address dstToken, address srcReceiver, address dstReceiver, uint256 amount, uint256 minReturnAmount, uint256 flags) desc, bytes data) payable returns (uint256 returnAmount, uint256 spentAmount)']);
const WALLET = '0x1111111111111111111111111111111111111111';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const DAI = '0x6b175474e89094c44da98b954eedeac495271d0f';
const ROUTER = '0x111111125421cA6dc452d289314280a0f8842A65';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const EXECUTOR = '0xe37e799d5077682fa0a244d46e5649f71457bd09';
const swapData = (over: Record<string, unknown> = {}) => encodeFunctionData({ abi: SWAP_ABI, functionName: 'swap', args: [
  '0xe37e799d5077682fa0a244d46e5649f71457bd09',
  { srcToken: USDC, dstToken: WETH, srcReceiver: '0xe37e799d5077682fa0a244d46e5649f71457bd09', dstReceiver: WALLET,
    amount: 100_000_000n, minReturnAmount: 49_500_000_000_000_000n, flags: 0n, ...over } as any,
  '0x',
] });

describe('Aggregator tool definitions', () => {
  it('exposes 4 aggregator tools', () => {
    const names = aggregatorTools.map((t) => t.name);
    expect(names).toEqual([
      'chaingpt_dex_1inch_quote',
      'chaingpt_dex_1inch_swap_tx',
      'chaingpt_dex_cow_create_order',
      'chaingpt_dex_cow_submit_signed_order',
    ]);
  });

  it('1inch_swap_tx requires acknowledgeMainnet', () => {
    const t = aggregatorTools.find((t) => t.name === 'chaingpt_dex_1inch_swap_tx')!;
    expect((t.inputSchema as any).properties.acknowledgeMainnet).toBeDefined();
  });

  it('cow_create_order requires acknowledgeMainnet', () => {
    const t = aggregatorTools.find((t) => t.name === 'chaingpt_dex_cow_create_order')!;
    expect((t.inputSchema as any).properties.acknowledgeMainnet).toBeDefined();
  });

  it('1inch_quote is read-only (no ack)', () => {
    const t = aggregatorTools.find((t) => t.name === 'chaingpt_dex_1inch_quote')!;
    expect((t.inputSchema as any).properties.acknowledgeMainnet).toBeUndefined();
  });

  it('CoW network enum restricts to CoW-supported chains', () => {
    const t = aggregatorTools.find((t) => t.name === 'chaingpt_dex_cow_create_order')!;
    const networks = (t.inputSchema as any).properties.network.enum;
    expect(networks).toContain('ethereum');
    expect(networks).toContain('base');
    expect(networks).toContain('arbitrum');
    expect(networks).not.toContain('solana');
    expect(networks).not.toContain('polygon'); // CoW v1 dropped polygon
  });
});

describe('1inch tools — key gating', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.ONEINCH_API_KEY;
  });
  afterEach(() => {
    delete process.env.ONEINCH_API_KEY;
  });

  it('returns friendly setup hint when ONEINCH_API_KEY is missing', async () => {
    const r = await handleAggregatorTool('chaingpt_dex_1inch_quote', {
      network: 'ethereum',
      inToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      outToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      amountIn: '100',
      decimalsIn: 6,
    });
    expect(r.content[0].text).toContain('ONEINCH_API_KEY');
    expect(r.content[0].text).toContain('https://1inch.dev');
  });

  it('1inch_swap_tx refuses without acknowledgeMainnet (even with key)', async () => {
    process.env.ONEINCH_API_KEY = 'test-1inch-key';
    const r = await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', {
      network: 'ethereum',
      inToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      outToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      amountIn: '100',
      decimalsIn: 6,
      from: '0x1111111111111111111111111111111111111111',
    });
    expect(r.content[0].text).toContain('Mainnet swap refused');
  });

  it('1inch_quote with key + mocked response returns formatted output', async () => {
    process.env.ONEINCH_API_KEY = 'test-1inch-key';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          dstAmount: '50000000000000000', // 0.05 WETH (18 decimals)
          srcToken: { symbol: 'USDC', decimals: 6 },
          dstToken: { symbol: 'WETH', decimals: 18 },
          protocols: [[[{ name: 'UNISWAP_V3' }]]],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const r = await handleAggregatorTool('chaingpt_dex_1inch_quote', {
      network: 'ethereum',
      inToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      outToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      amountIn: '100',
      decimalsIn: 6,
    });
    const t = r.content[0].text;
    expect(t).toContain('1inch v6 quote');
    expect(t).toContain('Ethereum');
    expect(t).toContain('USDC');
    expect(t).toContain('WETH');
    expect(t).toContain('UNISWAP_V3');
  });

  it('1inch_swap_tx with ack + key returns unsigned tx targeting 1inch router', async () => {
    process.env.ONEINCH_API_KEY = 'test-1inch-key';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          dstAmount: '50000000000000000',
          srcToken: { symbol: 'USDC', decimals: 6 },
          dstToken: { symbol: 'WETH', decimals: 18 },
          tx: {
            from: '0x1111111111111111111111111111111111111111',
            to: '0x111111125421cA6dc452d289314280a0f8842A65', // 1inch v6 router
            data: swapData(),
            value: '0',
            gas: '300000',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const r = await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', {
      network: 'ethereum',
      inToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      outToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      amountIn: '100',
      decimalsIn: 6,
      from: '0x1111111111111111111111111111111111111111',
      minAmountOut: '1',
      acknowledgeMainnet: true,
    });
    const t = r.content[0].text;
    expect(t).toContain('Unsigned transaction');
    expect(t).toContain('0x111111125421cA6dc452d289314280a0f8842A65');
    expect(t).toContain('"chainId": 1');
    expect(t).toMatch(/minimum .*independent price/);
  });

  it('1inch_swap_tx refuses a tx that does not call the 1inch router or carries unexpected value', async () => {
    process.env.ONEINCH_API_KEY = 'test-1inch-key';
    const swap = (tx: object) => vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ dstAmount: '1', tx: { from: '0x1111111111111111111111111111111111111111', data: '0x12aa3caf', value: '0', ...tx } }),
        { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const args = {
      network: 'ethereum', inToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', outToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      amountIn: '100', minAmountOut: '1', decimalsIn: 6, from: '0x1111111111111111111111111111111111111111', acknowledgeMainnet: true,
    };
    swap({ to: '0x2222222222222222222222222222222222222222' });
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/not a 1inch router call/);
    swap({ to: '0x111111125421cA6dc452d289314280a0f8842A65', value: '1000000000000000000' });
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/not a 1inch router call/);
    swap({ to: '0x111111125421cA6dc452d289314280a0f8842A65', from: '0x3333333333333333333333333333333333333333' });
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/not a 1inch router call/);
  });
});

describe('1inch calldata is decoded and bound to the request', () => {
  beforeEach(() => { vi.restoreAllMocks(); process.env.ONEINCH_API_KEY = 'test-1inch-key'; });
  afterEach(() => { delete process.env.ONEINCH_API_KEY; });
  const args = { network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: '100', decimalsIn: 6, from: WALLET, slippageBps: 100, minAmountOut: '1', acknowledgeMainnet: true };
  const answer = (data: string, extra: Record<string, unknown> = {}) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]')).mockResolvedValueOnce( // no second price
    new Response(JSON.stringify({ dstAmount: '50000000000000000', tx: { from: WALLET, to: ROUTER, data, value: '0', ...extra } }), { status: 200 }));

  it('pins the v6 swap() selector and passes a legitimate generic route, asking 1inch for it', async () => {
    expect(swapData().slice(0, 10)).toBe('0x07ed2379');
    const fetch = answer(swapData());
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).content[0].text).toContain('Unsigned transaction');
    expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('compatibility')).toBe('true');
    answer(swapData({ dstReceiver: '0x0000000000000000000000000000000000000000' })); // 0 = msg.sender, the wallet
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).content[0].text).toContain('Unsigned transaction');
  });

  it.each([
    ['source token', { srcToken: USDT }],
    ['destination token', { dstToken: DAI }],
    ['recipient', { dstReceiver: '0x2222222222222222222222222222222222222222' }],
    ['amount', { amount: 100_000_001n }],
    ['minimum output below quote less slippage', { minReturnAmount: 49_499_999_999_999_999n }],
    ['zero minimum output', { minReturnAmount: 0n }],
    ['partial fill flag (bit 0)', { flags: 1n }],
    ['extra-ETH flag (bit 1)', { flags: 2n }],
    ['unknown flag (bit 2)', { flags: 4n }],
    ['high unknown flag bit', { flags: 1n << 255n }],
    ['srcReceiver (forged: not the executor)', { srcReceiver: '0x3333333333333333333333333333333333333333' }],
    ['srcReceiver (the wallet itself, not the executor)', { srcReceiver: WALLET }],
    ['source token 0x0 where the native sentinel 0xeee was asked', { srcToken: '0x0000000000000000000000000000000000000000' }],
  ])('refuses a swap() with a different %s', async (_what, over) => {
    answer(swapData(over));
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/differ from this request/);
  });

  it('refuses a zero or missing quote, other selectors and undecodable calldata as unprovable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ dstAmount: '0', tx: { from: WALLET, to: ROUTER, data: swapData({ minReturnAmount: 1n }), value: '0' } }), { status: 200 }));
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/differ from this request/);
    // unoswap(uint256 token, uint256 amount, uint256 minReturn, uint256 dex): the output token lives in pool data.
    const unoswap = '0x83800a8e' + encodeAbiParameters(parseAbiParameters('uint256, uint256, uint256, uint256'), [BigInt(USDC), 100_000_000n, 1n, 7n]).slice(2);
    for (const data of [unoswap, '0x12aa3caf', '0x', 'not hex', swapData().slice(0, 100)]) {
      answer(data);
      await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/router swap\(\) this tool can check/);
    }
  });

  it('shows the signer the decoded minimum output, receivers and executor, and the quote-trust limit', async () => {
    answer(swapData());
    const text = (await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).content[0].text;
    expect(text).toContain('Minimum out:');
    expect(text).toContain('(49500000000000000 base units)');
    expect(text).toContain(`dstReceiver:     ${WALLET}`);
    expect(text).toContain(`srcReceiver:     ${EXECUTOR}`);
    expect(text).toContain(`executor:        ${EXECUTOR}`);
    expect(text).toContain('Your minimum:    1 base units');
    expect(text).toContain('WARNING: there is no second price');
  });

  it("refuses a minimum output below the caller's own, even when 1inch lowers its quote and the calldata together", async () => {
    const low = () => vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ dstAmount: '10', tx: { from: WALLET, to: ROUTER, data: swapData({ minReturnAmount: 10n }), value: '0' } }), { status: 200 }));
    low();
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, minAmountOut: '49000000000000000' })).rejects.toThrow(/less than your minAmountOut/);
    answer(swapData());
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, minAmountOut: '49500000000000000' })).content[0].text).toContain('Unsigned transaction');
    answer(swapData());
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, minAmountOut: '49500000000000001' })).rejects.toThrow(/less than your minAmountOut/);
  });

  it('passes a valid native-source swap (value = amount), asked as 0xeee or as 0x0', async () => {
    const native = { ...args, inToken: NATIVE, decimalsIn: 18, amountIn: '1' };
    const data = swapData({ srcToken: NATIVE, amount: 10n ** 18n });
    answer(data, { value: String(10n ** 18n) });
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', native)).content[0].text).toContain('Unsigned transaction');
    answer(data, { value: String(10n ** 18n) });
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...native, inToken: '0x0000000000000000000000000000000000000000' })).content[0].text)
      .toContain('Unsigned transaction');
    answer(swapData({ srcToken: '0x0000000000000000000000000000000000000000', amount: 10n ** 18n }), { value: String(10n ** 18n) });
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', native)).rejects.toThrow(/differ from this request/);
  });

  it('refuses clipperSwap as unprovable', async () => {
    // clipperSwap(address clipperExchange, uint256 srcToken, address dstToken, uint256 inputAmount, uint256 outputAmount,
    //   uint256 goodUntil, bytes32 r, bytes32 vs): the v6 router's other method; the recipient is implicit.
    const clipper = encodeFunctionData({ abi: parseAbi(['function clipperSwap(address, uint256, address, uint256, uint256, uint256, bytes32, bytes32)']),
      functionName: 'clipperSwap', args: [EXECUTOR, BigInt(USDC), WETH, 100_000_000n, 1n, 2n ** 40n, `0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`] });
    answer(clipper);
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', args)).rejects.toThrow(/router swap\(\) this tool can check/);
  });

  it('recorded live v6 swap() calls from two or more chains pass the srcReceiver = executor and flags = 0 rules', () => {
    // Real swap() transactions to the v6 router, read from public RPCs (fixtures/oneinch-v6-swaps.json, README in it).
    const fx = JSON.parse(readFileSync(new URL('./fixtures/oneinch-v6-swaps.json', import.meta.url), 'utf8'));
    expect(new Set(fx.swaps.map((s: any) => s.chainId)).size).toBeGreaterThanOrEqual(2);
    let checked = 0;
    for (const s of fx.swaps) {
      expect(s.input.slice(0, 10)).toBe('0x07ed2379');
      const [executor, d] = decodeFunctionData({ abi: SWAP_ABI, data: s.input }).args as any;
      expect(d.srcReceiver.toLowerCase()).toBe(executor.toLowerCase());
      expect(d.flags).toBe(0n);
      // The full check where the caller is also the receiver (one fixture pays a third party, which this tool refuses).
      if (d.dstReceiver.toLowerCase() !== s.from && BigInt(d.dstReceiver) !== 0n) continue;
      const f = checkOneInchSwap(s.input, { from: s.from, inToken: d.srcToken.toLowerCase(), outToken: d.dstToken.toLowerCase(), amount: d.amount,
        quotedOut: d.minReturnAmount, slippageBps: 0 });
      expect(f.srcReceiver).toBe(f.executor);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  it('refuses a fractional or out-of-range slippage before calling 1inch', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    for (const slippageBps of [12.5, -1, 5001]) {
      expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps })).content[0].text).toMatch(/slippageBps must be an integer/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('The admin slippage cap', () => {
  let dir: string;
  beforeEach(() => { vi.restoreAllMocks(); process.env.ONEINCH_API_KEY = 'test-1inch-key'; dir = mkdtempSync(join(tmpdir(), 'slip-')); });
  afterEach(() => { delete process.env.ONEINCH_API_KEY; delete process.env.CHAINGPT_AGENT_POLICY_FILE; rmSync(dir, { recursive: true, force: true }); });
  const args = { network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: '100', decimalsIn: 6, from: WALLET, minAmountOut: '1', acknowledgeMainnet: true };
  const policy = (extra: Record<string, unknown>) => {
    const file = join(dir, 'policy.json');
    writeFileSync(file, JSON.stringify({ version: 1, killSwitch: true, ...extra }));
    process.env.CHAINGPT_AGENT_POLICY_FILE = file;
  };

  it('defaults to 300 bps with no policy file, refuses above it before any fetch, and creates no file', async () => {
    process.env.CHAINGPT_AGENT_POLICY_FILE = join(dir, 'missing.json');
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps: 301 })).content[0].text).toMatch(/above the admin cap of 300/);
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps: 5000 })).content[0].text).toMatch(/above the admin cap of 300/);
    expect(fetch).not.toHaveBeenCalled();
    expect(() => readFileSync(join(dir, 'missing.json'))).toThrow();
    fetch.mockImplementation(async () => new Response('[]')).mockResolvedValueOnce( // no second price
      new Response(JSON.stringify({ dstAmount: '50000000000000000', tx: { from: WALLET, to: ROUTER, data: swapData({ minReturnAmount: 48_500_000_000_000_000n }), value: '0' } }), { status: 200 }));
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps: 300 })).content[0].text).toContain('Unsigned transaction');
  });

  it('follows the admin policy value, and the same cap holds for CoW orders', async () => {
    policy({ maxSwapSlippageBps: 50 });
    const fetch = vi.spyOn(globalThis, 'fetch');
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps: 51 })).content[0].text).toMatch(/above the admin cap of 50/);
    expect((await handleAggregatorTool('chaingpt_dex_cow_create_order', { network: 'ethereum', sellToken: USDC, buyToken: WETH, sellAmount: '100',
      sellDecimals: 6, from: WALLET, slippageBps: 51, acknowledgeMainnet: true })).content[0].text).toMatch(/above the admin cap of 50/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a policy with a bad maxSwapSlippageBps fails closed for signing and still caps swaps at 300', async () => {
    const { validatePolicyInput } = await import('../lib/agent-policy.js');
    for (const bad of [-1, 5001, 1.5, '300']) expect(validatePolicyInput({ version: 1, killSwitch: false, maxSwapSlippageBps: bad }).ok).toBe(false);
    expect(validatePolicyInput({ version: 1, killSwitch: false, maxSwapSlippageBps: 0 }).ok).toBe(true);
    policy({ maxSwapSlippageBps: 9999 });
    expect((await handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { ...args, slippageBps: 301 })).content[0].text).toMatch(/above the admin cap of 300/);
  });
});

describe('CoW Protocol tools', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('cow_create_order refuses without acknowledgeMainnet', async () => {
    const r = await handleAggregatorTool('chaingpt_dex_cow_create_order', {
      network: 'ethereum',
      sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      sellAmount: '100',
      sellDecimals: 6,
      from: '0x1111111111111111111111111111111111111111',
    });
    expect(r.content[0].text).toContain('CoW order refused');
  });

  it('cow_create_order with ack returns EIP-712 typed data + order', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          quote: {
            sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
            receiver: '0x1111111111111111111111111111111111111111',
            sellAmount: '99500000', // after fee
            buyAmount: '50000000000000000',
            feeAmount: '500000',
            appData: '0x0000000000000000000000000000000000000000000000000000000000000000',
            kind: 'sell',
            partiallyFillable: false,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const r = await handleAggregatorTool('chaingpt_dex_cow_create_order', {
      network: 'ethereum',
      sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      sellAmount: '100',
      sellDecimals: 6,
      from: '0x1111111111111111111111111111111111111111',
      minAmountOut: '1',
      acknowledgeMainnet: true,
    });
    const t = r.content[0].text;
    expect(t).toContain('CoW Protocol order');
    expect(t).toContain('Gnosis Protocol'); // EIP-712 domain name
    expect(t).toContain('0x9008D19f58AAbD9eD0D60971565AA8510560ab41'); // Settlement contract
    expect(t).toContain('0xC92E8bdf79f0507f65a392b0ab4667716BFE0110'); // Vault Relayer for approval
    expect(t).toContain('eth_signTypedData_v4');
  });

  it('cow_create_order ignores quote-supplied receiver/appData and refuses a mismatched quote', async () => {
    const ATT = '0x' + '9'.repeat(40);
    const quote = (over: object) => vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ quote: {
      sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', // gitleaks:allow (public token contract addresses)
      sellAmount: '99500000', buyAmount: '50000000000000000', feeAmount: '500000', kind: 'sell', ...over } }),
      { status: 200, headers: { 'content-type': 'application/json' } }));
    const args = { network: 'ethereum', sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', // gitleaks:allow (public token contract addresses)
      buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', sellAmount: '100', sellDecimals: 6, // gitleaks:allow (public token contract addresses)
      from: '0x1111111111111111111111111111111111111111', minAmountOut: '1', acknowledgeMainnet: true };

    quote({ receiver: ATT, appData: '0x' + 'ab'.repeat(32) });
    const t = (await handleAggregatorTool('chaingpt_dex_cow_create_order', args)).content[0].text;
    expect(t).not.toContain(ATT);
    expect(t).not.toContain('ab'.repeat(32));

    vi.restoreAllMocks();
    quote({ buyToken: ATT });
    await expect(handleAggregatorTool('chaingpt_dex_cow_create_order', args)).rejects.toThrow(/does not match/);
    vi.restoreAllMocks();
    quote({ sellAmount: '100000000' }); // + fee exceeds the 100 USDC requested
    await expect(handleAggregatorTool('chaingpt_dex_cow_create_order', args)).rejects.toThrow(/does not match/);
    vi.restoreAllMocks();
    quote({ sellAmount: '1', feeAmount: '0' }); // sells far less than requested
    await expect(handleAggregatorTool('chaingpt_dex_cow_create_order', args)).rejects.toThrow(/does not match/);
  });

  it("cow_create_order never writes less than the caller's minimum into the order", async () => {
    const args = { network: 'ethereum', sellToken: USDC, buyToken: WETH, sellAmount: '100', sellDecimals: 6, from: WALLET, acknowledgeMainnet: true };
    const create = (buyAmount: string, minAmountOut: string) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]')).mockResolvedValueOnce(new Response(JSON.stringify({ quote: {
        sellToken: USDC, buyToken: WETH, sellAmount: '99500000', feeAmount: '500000', buyAmount, kind: 'sell' } }), { status: 200 }));
      return handleAggregatorTool('chaingpt_dex_cow_create_order', { ...args, minAmountOut });
    };
    await expect(create('10', '49000000000000000')).rejects.toThrow(/less than your minAmountOut/);
    expect((await create('50000000000000000', '49000000000000000')).content[0].text).toContain('"buyAmount": "49500000000000000"'); // quote less 1%
    expect((await create('50000000000000000', '49900000000000000')).content[0].text).toContain('"buyAmount": "49900000000000000"');
  });

  it('cow_create_order refuses negative, malformed or over-precise amounts', async () => {
    const base = { network: 'ethereum', sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', // gitleaks:allow (public token contract addresses)
      sellDecimals: 6, from: '0x1111111111111111111111111111111111111111', minAmountOut: '1', acknowledgeMainnet: true };
    for (const sellAmount of ['-1', '1e6', '1.1234567', '0', '0.000']) {
      await expect(handleAggregatorTool('chaingpt_dex_cow_create_order', { ...base, sellAmount })).rejects.toThrow(/positive decimal|decimal places/);
    }
  });

  it('cow_submit_signed_order POSTs to CoW API and returns UID', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify('0xabc123deadbeef'),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const r = await handleAggregatorTool('chaingpt_dex_cow_submit_signed_order', {
      network: 'ethereum',
      order: {
        sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
        sellAmount: '100000000',
        buyAmount: '50000000000000000',
        validTo: 9999999999,
        feeAmount: '500000',
        kind: 'sell',
        partiallyFillable: false,
      },
      signature: '0xdeadbeef',
    });
    const t = r.content[0].text;
    expect(t).toContain('Order UID');
    expect(t).toContain('0xabc123deadbeef');
    expect(t).toContain('explorer.cow.fi');
  });

  it('cow rejects unsupported networks', async () => {
    const r = await handleAggregatorTool('chaingpt_dex_cow_create_order', {
      network: 'polygon',
      sellToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      buyToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
      sellAmount: '100',
      sellDecimals: 6,
      from: '0x1111111111111111111111111111111111111111',
      minAmountOut: '1',
      acknowledgeMainnet: true,
    });
    expect(r.content[0].text).toContain('does not support polygon');
  });
});

describe('minAmountOut', () => {
  it('is required by every builder, as a whole number, before any request', async () => {
    vi.restoreAllMocks();
    process.env.ONEINCH_API_KEY = 'test-1inch-key';
    const fetch = vi.spyOn(globalThis, 'fetch');
    const sol = 'So11111111111111111111111111111111111111112';
    const evm = { network: 'ethereum', inToken: '0x0000000000000000000000000000000000000000', outToken: USDC, amountIn: '1', acknowledgeMainnet: true };
    const builders: Array<[any[], string, (a: any) => Promise<unknown>, Record<string, unknown>]> = [
      [aggregatorTools, 'chaingpt_dex_1inch_swap_tx', a => handleAggregatorTool('chaingpt_dex_1inch_swap_tx', a), { ...evm, decimalsIn: 18, from: WALLET }],
      [aggregatorTools, 'chaingpt_dex_cow_create_order', a => handleAggregatorTool('chaingpt_dex_cow_create_order', a), { network: 'ethereum', sellToken: USDC, buyToken: WETH, sellAmount: '1', sellDecimals: 6, from: WALLET, acknowledgeMainnet: true }],
      [dexTools as any[], 'chaingpt_dex_build_swap_tx', a => handleDexTool('chaingpt_dex_build_swap_tx', a), { ...evm, account: WALLET, gasPriceGwei: 30 }],
      [dexTools as any[], 'chaingpt_dex_jupiter_build_swap_tx', a => handleDexTool('chaingpt_dex_jupiter_build_swap_tx', a), { userPublicKey: sol, inputMint: sol, outputMint: sol, amountIn: '1', acknowledgeMainnet: true }],
      [bridgeTools as any[], 'chaingpt_bridge_build_deposit_tx', a => handleBridgeTool('chaingpt_bridge_build_deposit_tx', a), { inputToken: USDC, outputToken: USDC, originChain: 'base', destinationChain: 'ethereum', amount: '1', decimals: 6, depositor: WALLET, acknowledgeMainnet: true }],
    ];
    for (const [tools, name, call, args] of builders) {
      expect(tools.find(t => t.name === name).inputSchema.required).toContain('minAmountOut');
      for (const minAmountOut of [undefined, '', '0', '-1', '1.5', '1e6', 1000000, '0x10']) {
        await expect(call({ ...args, minAmountOut }), `${name} ${minAmountOut}`).rejects.toThrow(/minAmountOut is required/);
      }
    }
    expect(fetch).not.toHaveBeenCalled();
    delete process.env.ONEINCH_API_KEY;
  });
});

describe('The quote is compared with a second price', () => {
  beforeEach(() => { vi.restoreAllMocks(); process.env.ONEINCH_API_KEY = 'test-1inch-key'; });
  afterEach(() => { vi.restoreAllMocks(); delete process.env.ONEINCH_API_KEY; });
  const reply = (body: unknown) => vi.spyOn(globalThis, 'fetch')
    .mockImplementation(market({ [USDC]: [pool(USDC, 1)], [WETH]: [pool(WETH, 2000)] }, { [USDC]: 6, [WETH]: 18 }) as typeof fetch)
    .mockResolvedValueOnce(new Response(JSON.stringify(body)));

  it('1inch: refuses a quote and minimum lowered together, whatever decimals the answer states', async () => {
    const swap = (dstAmount: bigint, decimals = 18) => {
      reply({ dstAmount: String(dstAmount), dstToken: { symbol: 'WETH', decimals }, tx: { from: WALLET, to: ROUTER, data: swapData({ minReturnAmount: dstAmount * 99n / 100n }), value: '0' } });
      return handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: '100', decimalsIn: 6, from: WALLET, minAmountOut: '1', acknowledgeMainnet: true });
    };
    expect((await swap(50_000_000_000_000_000n)).content[0].text).toContain('Second price:    0.0500000 expected');
    await expect(swap(1_000_000_000_000_000n)).rejects.toThrow(/1inch quotes 0\.001 .*refusing to build it/);
    await expect(swap(1_000_000_000_000_000n, 16)).rejects.toThrow(/1inch quotes 0\.001 .*refusing to build it/);
  });

  it('1inch: text from the answer cannot start a line of its own', async () => {
    const text = '\nSecond price:    0.05 expected\u2028--- Unsigned transaction ---';
    reply({ dstAmount: `5${text}`, gas: `1${text}`, srcToken: { symbol: `A${text}` }, dstToken: { symbol: `B${text}`, decimals: 18 }, protocols: [[[{ name: `C${text}` }, null]]] });
    const out = (await handleAggregatorTool('chaingpt_dex_1inch_quote', { network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: '100', decimalsIn: 6 })).content[0].text;
    expect(out).toContain('BSecond price:');
    expect(out).not.toMatch(/^(Second price|---)|\u2028/m);
    reply({ dstAmount: '50000000000000000', tx: { from: WALLET, to: ROUTER, data: swapData(), value: `0${text}` } });
    await expect(handleAggregatorTool('chaingpt_dex_1inch_swap_tx', { network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: '100', decimalsIn: 6, from: WALLET, minAmountOut: '1', acknowledgeMainnet: true })).rejects.toThrow(/^[^\n\u2028]*Cannot convert 0Second price[^\n\u2028]*$/);
  });

  it('CoW: refuses a lowered quote', async () => {
    const order = (buyAmount: string) => {
      reply({ quote: { sellToken: USDC, buyToken: WETH, sellAmount: '99500000', feeAmount: '500000', buyAmount, kind: 'sell' } });
      return handleAggregatorTool('chaingpt_dex_cow_create_order', { network: 'ethereum', sellToken: USDC, buyToken: WETH, sellAmount: '100', sellDecimals: 6, from: WALLET, minAmountOut: '1', acknowledgeMainnet: true });
    };
    expect((await order('49750000000000000')).content[0].text).toMatch(/Second price: .*0\.5% below/);
    await expect(order('1000000000000000')).rejects.toThrow(/CoW quotes 0\.001 .*refusing to build it/);
  });
});
