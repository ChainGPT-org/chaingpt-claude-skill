import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pricesAsked } from '../lib/asked-token.js';
import { handleResearchTool } from '../tools/research.js';
import { handleIntelTool } from '../tools/intel.js';
import { handleTronTool } from '../tools/tron.js';

vi.mock('@chaingpt/ainews', () => ({ AINews: class { getNews = async () => ({ data: [] }); } }));

const ASKED = '0xAAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa', OTHER = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB';
const TRON_ASKED = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', TRON_OTHER = 'TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR';
const asked = { address: ASKED.toLowerCase(), symbol: 'ASK', name: 'Asked Coin' }, other = { address: OTHER, symbol: 'OTH', name: 'Other' };
const pair = (baseToken: object, quoteToken: object, priceUsd: string, h24: number) =>
  ({ chainId: 'ethereum', dexId: 'uniswap', pairAddress: '0xpair', baseToken, quoteToken, priceUsd, volume: { h24 }, liquidity: { usd: h24 }, priceChange: { h24: 1 } });
// The pair with the most trading shows the other token's price.
const wrongFirst = [pair(other, asked, '777', 9_000_000), pair(asked, other, '2', 50_000)];

let urls: string[];
const answer = (pairs: unknown[]) => {
  urls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
    urls.push(String(url));
    return new Response(JSON.stringify(String(url).includes('/token-pairs/') ? pairs : String(url).includes('dexscreener') ? { pairs } : {}));
  });
};
const text = async (call: Promise<{ content: Array<{ text: string }> }>) => (await call).content[0].text;
beforeEach(() => { vi.restoreAllMocks(); });

describe('A price is only shown for the token asked for', () => {
  it.each([['address', ASKED], ['symbol', 'ask'], ['symbol with $', '$ASK'], ['name', 'asked coin']])('research_token by %s', async (_, query) => {
    answer(wrongFirst);
    const out = await text(handleResearchTool('chaingpt_research_token', { query }));
    expect(out).toContain(`$2.00000 per ASK (${asked.address})`);
    expect(out).not.toContain('777');
  });

  it.each([['address', ASKED, 'another price source'], ['symbol', 'ASK', 'contract address']])('research_token by %s refuses without such a pair', async (_, query, next) => {
    answer([wrongFirst[0]]);
    const out = await text(handleResearchTool('chaingpt_research_token', { query }));
    expect(out).toMatch(/^No price for/);
    expect(out).toContain(next);
    expect(out).not.toContain('777');
  });

  it('research_pairs names the token each price belongs to', async () => {
    answer([wrongFirst[0]]);
    expect(await text(handleResearchTool('chaingpt_research_pairs', { address: ASKED }))).toContain(`$777.000 per OTH (${OTHER})`);
  });

  it('intel_token takes price and security check from the token asked for', async () => {
    answer(wrongFirst);
    const out = await text(handleIntelTool('chaingpt_intel_token', { query: ASKED, newsLimit: 1 }));
    expect(out).toContain('$2.00000');
    expect(out).not.toContain('777');
    expect(urls.filter((url) => url.includes('gopluslabs'))).toEqual([expect.stringContaining(asked.address)]);
    answer([wrongFirst[0]]);
    expect(await text(handleIntelTool('chaingpt_intel_token', { query: ASKED, newsLimit: 1, chain: 'ethereum' }))).toContain('no DexScreener price for this token');
    expect(urls.filter((url) => url.includes('gopluslabs'))).toEqual([expect.stringContaining(ASKED)]);
  });

  it('tron_research_token leaves out pairs that price the other token', async () => {
    const tron = { address: TRON_ASKED, symbol: 'USDT' }, second = { address: TRON_OTHER, symbol: 'OTH' };
    answer([pair(second, tron, '777', 9_000_000), pair(tron, second, '1', 50_000)]);
    const out = await text(handleTronTool('chaingpt_tron_research_token', { token: 'USDT' }));
    expect(out).toContain('$1 per USDT');
    expect(out).not.toContain('777');
    answer([pair(second, tron, '777', 9_000_000)]);
    expect(await text(handleTronTool('chaingpt_tron_research_token', { token: 'USDT' }))).toContain('No DexScreener price found');
  });

  it.each([['BTC', 'WBTC'], ['BTC', 'BTCB'], ['$eth', 'WETH'], ['BNB', 'WBNB'], ['POL', 'WPOL'], ['AVAX', 'WAVAX']])(
    'asked for %s, shows the traded %s and not a small token with the same symbol', async (query, wrapped) => {
      const real = { address: OTHER, symbol: wrapped, name: 'Wrapped' }, fake = { address: ASKED, symbol: query.replace('$', ''), name: 'Fake' };
      answer([pair(fake, asked, '777', 20_000), pair(real, asked, '2', 9_000_000)]);
      const out = await text(handleResearchTool('chaingpt_research_token', { query }));
      expect(out).toContain(`$2.00000 per ${wrapped} (${OTHER})`);
      expect(out).not.toContain('777');
    });

  it('gives no other symbol a wrapped variant', async () => {
    answer([pair({ address: OTHER, symbol: 'WASK', name: 'Wrapped' }, asked, '777', 9_000_000), pair(asked, other, '2', 20_000)]);
    expect(await text(handleResearchTool('chaingpt_research_token', { query: 'ASK' }))).toContain(`$2.00000 per ASK (${asked.address})`);
    expect(pricesAsked({ baseToken: { symbol: 'BTC' } }, 'WBTC')).toBe(false);
    expect(pricesAsked({ baseToken: { symbol: 'ASK' } }, 'constructor')).toBe(false);
  });

  it('tells base58 addresses apart by upper and lower case, and never matches an address against a symbol', () => {
    expect(pricesAsked({ baseToken: { address: TRON_ASKED } }, TRON_ASKED)).toBe(true);
    expect(pricesAsked({ baseToken: { address: TRON_ASKED.toLowerCase() } }, TRON_ASKED)).toBe(false);
    expect(pricesAsked({ baseToken: { address: OTHER, symbol: ASKED, name: TRON_ASKED } }, ASKED)).toBe(false);
    expect(pricesAsked({ baseToken: { address: OTHER, symbol: ASKED, name: TRON_ASKED } }, TRON_ASKED)).toBe(false);
    expect(pricesAsked({}, 'ASK')).toBe(false);
    expect(pricesAsked({ baseToken: { symbol: 'ASK' } }, '$')).toBe(false); // the pair has no name
  });
});
