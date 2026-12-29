interface Priced { baseToken?: { address?: string; symbol?: string; name?: string } }

/** A 0x address, or a base58 one (Solana, Tron). Everything else is a symbol or a name. */
export const isTokenAddress = (query: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(query) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(query);

/** Main coins trade on chains as these tokens. Without them, asking for BTC would only find tokens that call themselves BTC. */
const WRAPPED = new Map([['eth', ['weth']], ['btc', ['wbtc', 'btcb']], ['bnb', ['wbnb']], ['pol', ['wpol']], ['avax', ['wavax']]]);

/**
 * Whether the pair shows the price of the token asked for. DexScreener's price, market cap and change are always those of
 * the pair's first token (baseToken), but its answers also hold pairs in which the token asked for is only the second one.
 */
export function pricesAsked({ baseToken }: Priced, query: string): boolean {
  if (/^0x/i.test(query)) return baseToken?.address?.toLowerCase() === query.toLowerCase();
  if (isTokenAddress(query)) return baseToken?.address === query; // base58: upper and lower case differ
  const plain = (text = '') => text.trim().replace(/^\$/, '').toLowerCase();
  const asked = plain(query), symbol = plain(baseToken?.symbol);
  return asked !== '' && (symbol === asked || plain(baseToken?.name) === asked || !!WRAPPED.get(asked)?.includes(symbol));
}
