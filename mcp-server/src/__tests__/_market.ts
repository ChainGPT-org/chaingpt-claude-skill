/** A made-up market for tests: answers DexScreener and decimals lookups; `other` answers the rest. */
export const pool = (address: string, priceUsd: number, over: Record<string, unknown> = {}) => ({
  chainId: 'ethereum', baseToken: { address, symbol: 'AAA' }, quoteToken: { address: '0x' + 'e1'.repeat(20), symbol: 'BBB' },
  priceUsd: String(priceUsd), priceNative: '1', volume: { h24: 5_000_000 }, liquidity: { usd: 5_000_000 }, ...over,
});

export function market(pools: Record<string, unknown>, decimals: Record<string, number>, other: (url: string) => unknown = () => []) {
  return async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes('dexscreener')) {
      const answer = pools[decodeURIComponent(url.split('/').pop()!)] ?? [];
      if (answer instanceof Error) throw answer;
      return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
    }
    const rpc = init?.body ? JSON.parse(String(init.body)) : {};
    const places = rpc.method === 'eth_call' ? decimals[rpc.params[0].to] : rpc.method === 'getTokenSupply' ? decimals[rpc.params[0]] : undefined;
    if (rpc.method && places === undefined) return new Response('{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no such token"}}');
    if (rpc.method === 'eth_call') return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x' + places!.toString(16).padStart(64, '0') }));
    if (rpc.method) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: { decimals: places } } }));
    return new Response(JSON.stringify(other(url)));
  };
}
