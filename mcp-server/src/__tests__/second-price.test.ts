import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './_setup.js';
import { checkSecondPrice } from '../lib/second-price.js';
import { market, pool } from './_market.js';

const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const FAKE = '0x' + '9'.repeat(40);
const decimals = { [USDC]: 6, [WETH]: 18 };
const fair = { [USDC]: [pool(USDC, 1)], [WETH]: [pool(WETH, 2000)] };
// 100 USDC for WETH at $2,000 each: 0.05 WETH.
const check = (quotedOut = 50_000_000_000_000_000n, over = {}) =>
  checkSecondPrice({ provider: 'Test', network: 'ethereum', inToken: USDC, outToken: WETH, amountIn: 100_000_000n, quotedOut, floor: 7n, ...over });
const use = (pools: Record<string, unknown>, places: Record<string, number> = decimals) => vi.spyOn(globalThis, 'fetch').mockImplementation(market(pools, places) as typeof fetch);
const WARNING = /WARNING: there is no second price.*your own minimum \(minAmountOut, 7 base units\)/;

describe('second price', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes a fair quote and shows the comparison', async () => {
    use(fair);
    await expect(check()).resolves.toMatch(/^Second price: +0\.0500000 expected .*0\.0% above/);
    await expect(check(52_490_000_000_000_000n)).resolves.toMatch(/^Second price: .*5\.0% above/);
  });

  it('refuses a quote more than 5% below, and not one just inside', async () => {
    use(fair);
    await expect(check(47_510_000_000_000_000n)).resolves.toMatch(/5\.0% below/);
    await expect(check(47_490_000_000_000_000n)).rejects.toThrow(/Test quotes 0\.04749 .*refusing to build it/);
    await expect(check(1n)).rejects.toThrow(/refusing to build it/);
  });

  it('accepts exactly 5% either way', async () => {
    use({ [USDC]: [pool(USDC, 1)], [WETH]: [pool(WETH, 1)] }, { [USDC]: 6, [WETH]: 6 });
    await expect(check(950_209n, { amountIn: 1_000_220n })).resolves.toMatch(/^Second price: .*5\.0% below/);
    await expect(check(950_208n, { amountIn: 1_000_220n })).rejects.toThrow(/refusing to build it/);
    await expect(check(1_050_231n, { amountIn: 1_000_220n })).resolves.toMatch(/^Second price: .*5\.0% above/);
    await expect(check(1_050_232n, { amountIn: 1_000_220n })).resolves.toMatch(/WARNING: this quote is 5\.0% above/);
  });

  it('warns about a quote more than 5% above, because then the second price may be the wrong one', async () => {
    use(fair);
    await expect(check(52_510_000_000_000_000n)).resolves.toMatch(/WARNING: this quote is 5\.0% above .*your own minimum \(minAmountOut, 7 base units\)/);
  });

  it.each<[string, Record<string, unknown>]>([
    ['two pools that disagree', { ...fair, [WETH]: [pool(WETH, 2000), pool(WETH, 3000)] }],
    ['no pools for the output token', { ...fair, [WETH]: [] }],
    ['no pools for the input token', { ...fair, [USDC]: [] }],
    ['too little trading', { ...fair, [WETH]: [pool(WETH, 2000, { volume: { h24: 9_999 } })] }],
    ['no trading figure', { ...fair, [WETH]: [pool(WETH, 2000, { volume: undefined })] }],
    ['an almost empty pool', { ...fair, [WETH]: [pool(WETH, 2000, { liquidity: { usd: 9_999 } })] }],
    ['only a token with the same symbol', { ...fair, [WETH]: [pool(FAKE, 1)] }],
    ['only the same address on another chain', { ...fair, [WETH]: [pool(WETH, 1, { chainId: 'bsc' })] }],
    ['a price that is no number', { ...fair, [WETH]: [pool(WETH, 2000, { priceUsd: null })] }],
    ['a price of zero', { ...fair, [WETH]: [pool(WETH, 0)] }],
    ['an answer that is no list', { ...fair, [WETH]: { pairs: null } }],
    ['no answer', { ...fair, [WETH]: new Error('fetch failed') }],
    ['an error answer', { ...fair, [WETH]: new Response('busy', { status: 429 }) }],
  ])('warns and names the own minimum with %s', async (_label, pools) => {
    use(pools);
    await expect(check(1n)).resolves.toMatch(WARNING);
  });

  it('warns when the chain does not answer with the decimals', async () => {
    use(fair, { [USDC]: 6 });
    await expect(check()).resolves.toMatch(WARNING);
  });

  it('ignores a busy token with the same symbol next to the real one', async () => {
    use({ ...fair, [WETH]: [pool(FAKE, 1), pool(FAKE, 1), pool(WETH, 2000)] });
    await expect(check(1_000_000_000_000_000n)).rejects.toThrow(/refusing to build it/);
    await expect(check()).resolves.toMatch(/0\.0% above/);
  });

  it('prices a token listed second in the pool', async () => {
    const listed = pool('0x' + '7'.repeat(40), 30, { quoteToken: { address: WETH.toUpperCase().replace('0X', '0x'), symbol: 'WETH' }, priceNative: '0.015' });
    use({ ...fair, [WETH]: [listed] });
    await expect(check()).resolves.toMatch(/0\.0% (above|below)/);
    await expect(check(40_000_000_000_000_000n)).rejects.toThrow(/20\.0% below/);
  });

  it('reads a recorded answer (29 December 2026, shortened)', async () => {
    const { usdc, weth } = JSON.parse(readFileSync(new URL('./fixtures/dexscreener-token-pairs.json', import.meta.url), 'utf8'));
    use({ [USDC]: usdc, [WETH]: weth });
    await expect(check(64_200_000_000_000_000n)).resolves.toMatch(/^Second price: +0\.0642/);
    await expect(check(60_000_000_000_000_000n)).rejects.toThrow(/refusing to build it/);
    // The same pools seen from their second token: a dollar.
    const seen = weth.filter((p: any) => p.quoteToken.symbol === 'USDC').map((p: any) => ({ ...p, volume: { h24: 1e6 } }));
    use({ [USDC]: [{ ...seen[0] }], [WETH]: weth });
    await expect(check(64_200_000_000_000_000n)).resolves.toMatch(/^Second price: +0\.0642/);
  });

  it('takes the middle of two pools that agree', async () => {
    use({ ...fair, [WETH]: [pool(WETH, 2040), pool(WETH, 1960)] });
    await expect(check()).resolves.toMatch(/0\.0% above/);
  });

  it('takes the middle price, so one odd pool does not decide', async () => {
    use({ ...fair, [WETH]: [pool(WETH, 1), pool(WETH, 2000), pool(WETH, 2010)] });
    await expect(check()).resolves.toMatch(/0\.0% above/);
    use({ ...fair, [WETH]: [pool(WETH, 1e9), pool(WETH, 2000), pool(WETH, 1990)] });
    await expect(check(1_000_000_000_000_000n)).rejects.toThrow(/refusing to build it/);
    use({ ...fair, [WETH]: [pool(WETH, 0), pool(WETH, 0), pool(WETH, 2000)] }); // no price, so not counted
    await expect(check(1_000_000_000_000_000n)).rejects.toThrow(/refusing to build it/);
  });

  it('prices the native coin through its wrapped token, with 18 decimals', async () => {
    const fetch = use(fair, { [USDC]: 6 });
    await expect(check(50_000_000_000_000_000n, { outToken: NATIVE })).resolves.toMatch(/0\.0% above/);
    expect(fetch.mock.calls.map(c => String(c[0])).filter(u => u.includes('dexscreener')).sort()).toEqual([USDC, WETH].map(a => `https://api.dexscreener.com/token-pairs/v1/ethereum/${a}`));
  });

  it('tells Solana addresses apart by upper and lower case', async () => {
    const SOL = 'So11111111111111111111111111111111111111112', USD = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const swap = { network: 'solana', inToken: SOL, outToken: USD, amountIn: 1_000_000_000n };
    const on = { chainId: 'solana' };
    use({ [SOL]: [pool(SOL, 180, on)], [USD]: [pool(USD, 1, on)] }, { [SOL]: 9, [USD]: 6 });
    await expect(check(180_000_000n, swap)).resolves.toMatch(/0\.0% above/);
    await expect(check(170_000_000n, swap)).rejects.toThrow(/refusing to build it/);
    use({ [SOL]: [pool(SOL, 180, on)], [USD]: [pool(USD.toLowerCase(), 1, on)] }, { [SOL]: 9, [USD]: 6 });
    await expect(check(1n, swap)).resolves.toMatch(WARNING);
  });
});
