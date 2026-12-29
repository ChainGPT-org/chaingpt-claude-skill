import { fetchErc20Decimals } from './agent-erc20.js';
import { CHAINS, rpcEndpoints } from './chains.js';
import { httpJson, jsonRpcFallback } from './http.js';

// A swap provider's answer holds both its quote and the transaction. This compares the quote with a price that
// doesn't come from that provider.
const MAX_APART = 0.05; // a quote further below the second price is refused, one further above it gets a warning
const ROUNDING = 1e-9; // exactly 5% is still accepted, however the division rounds
const MIN_USD = 10_000; // a pool counts only with this much trading in 24 hours, and this much in it

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
// The native coin is listed under its wrapped token.
const WRAPPED: Record<string, string> = {
  ethereum: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  bsc: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  polygon: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  arbitrum: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1',
  optimism: '0x4200000000000000000000000000000000000006',
  base: '0x4200000000000000000000000000000000000006',
  avalanche: '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7',
  linea: '0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f',
  scroll: '0x5300000000000000000000000000000000000004',
  blast: '0x4300000000000000000000000000000000000004',
};

/**
 * US dollars for one token: the median of its pools with enough trading, matched by chain and address, never by symbol.
 * Two middle prices that are too far apart are no price: one of them is wrong, and it isn't clear which.
 */
async function usdPrice(network: string, token: string): Promise<number | undefined> {
  const chain = CHAINS[network]?.dexscreener;
  const address = token === NATIVE ? WRAPPED[network] : token;
  if (!chain || !address) return undefined;
  const fold = (a: unknown) => (network === 'solana' ? String(a) : String(a).toLowerCase());
  const pools = await httpJson<any>(`https://api.dexscreener.com/token-pairs/v1/${chain}/${encodeURIComponent(address)}`, { timeoutMs: 8_000 });
  if (!Array.isArray(pools)) return undefined;
  const prices = pools
    .filter(p => p?.chainId === chain && Number(p.volume?.h24) >= MIN_USD && Number(p.liquidity?.usd) >= MIN_USD)
    // priceUsd is the base token's price, priceNative the same price in the quote token.
    .map(p => (fold(p.baseToken?.address) === fold(address) ? Number(p.priceUsd)
      : fold(p.quoteToken?.address) === fold(address) ? Number(p.priceUsd) / Number(p.priceNative) : NaN))
    .filter(price => Number.isFinite(price) && price > 0)
    .sort((a, b) => a - b);
  const low = prices[(prices.length - 1) >> 1], high = prices[prices.length >> 1];
  return high <= low * (1 + MAX_APART) ? (low + high) / 2 : undefined;
}

/** Read on chain: a provider that lies about its quote can lie about decimals too. */
async function tokenDecimals(network: string, token: string): Promise<number> {
  if (token === NATIVE) return 18;
  if (network !== 'solana') return fetchErc20Decimals(network, token);
  return (await jsonRpcFallback<any>(rpcEndpoints('solana'), 'getTokenSupply', [token])).value.decimals;
}

/**
 * Throws when the quote is more than 5% below the second price. Otherwise returns the line to show: the comparison,
 * or a warning when there is no second price or it is more than 5% below the quote.
 */
export async function checkSecondPrice(swap: { provider: string; network: string; inToken: string; outToken: string; amountIn: bigint; quotedOut: bigint; floor: bigint }): Promise<string> {
  const { provider, network, inToken, outToken } = swap;
  const [priceIn = NaN, priceOut = NaN, decimalsIn = NaN, decimalsOut = NaN] = await Promise.all(
    [usdPrice(network, inToken), usdPrice(network, outToken), tokenDecimals(network, inToken), tokenDecimals(network, outToken)]
      .map(answer => answer.catch(() => undefined)),
  );
  const expected = ((Number(swap.amountIn) / 10 ** decimalsIn) * priceIn) / priceOut;
  const quoted = Number(swap.quotedOut) / 10 ** decimalsOut;
  const onlyYours = `Only your own minimum (minAmountOut, ${swap.floor} base units) protects you from a bad price. Check it against an independent price before you sign.`;
  if (!(expected > 0 && Number.isFinite(expected) && Number.isFinite(quoted))) {
    return `⚠ WARNING: there is no second price for this swap (no answer from DexScreener or the chain, too little trading, or prices that disagree). ${onlyYours}`;
  }
  const difference = `${Math.abs((quoted / expected - 1) * 100).toFixed(1)}% ${quoted < expected ? 'below' : 'above'}`;
  if (quoted / expected < 1 - MAX_APART - ROUNDING) {
    throw new Error(`${provider} quotes ${quoted} of the output token, ${difference} the ${expected.toPrecision(6)} that DexScreener's prices give (at most ${MAX_APART * 100}% below is accepted); refusing to build it.`);
  }
  if (quoted / expected > 1 + MAX_APART + ROUNDING) {
    return `⚠ WARNING: this quote is ${difference} what DexScreener's prices give, so one of the two is wrong. ${onlyYours}`;
  }
  return `Second price:    ${expected.toPrecision(6)} expected from DexScreener's prices; this quote is ${difference} that.`;
}
