import { ALL_CHAIN_SLUGS, resolveChain } from '../lib/chains.js';
import { httpJson } from '../lib/http.js';
import { isTokenAddress, pricesAsked } from '../lib/asked-token.js';
/**
 * Token research tools backed by DexScreener (no key required, ~60 rps).
 *
 * - chaingpt_research_token : look up a token by symbol or contract address
 * - chaingpt_research_pairs : list trading pairs / pools for a token
 * - chaingpt_research_trending : 24h trending tokens (DexScreener "boosted")
 *
 * DexScreener returns the same shape across all chains so the multi-chain
 * UX comes for free. We add chain-name resolution and pretty-print top
 * fields developers actually care about: price, 24h volume, liquidity,
 * FDV/market cap, top pair URL.
 */
const DEXSCREENER_BASE = 'https://api.dexscreener.com/latest/dex';
export const researchTools = [
    {
        name: 'chaingpt_research_token',
        description: 'Look up live market data for a token by contract address or symbol search. Returns price, 24h volume, ' +
            'liquidity, market cap, FDV, top trading pair, and primary DEX. Multi-chain. Powered by DexScreener. ' +
            '0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'Either a contract address (0x… on EVM, base58 on Solana) or a token symbol like "WIF" or "CGPT". ' +
                        'For a swap, ask by address and chain: several tokens can share a symbol, and the same address can be another ' +
                        'token on another chain. ETH, BTC, BNB, POL and AVAX also find their wrapped tokens.',
                },
                chain: {
                    type: 'string',
                    enum: ALL_CHAIN_SLUGS,
                    description: 'Restrict to a specific chain. Optional; if omitted, returns the top pair across all chains.',
                },
            },
            required: ['query'],
        },
    },
    {
        name: 'chaingpt_research_pairs',
        description: 'List trading pairs (pools) for a token contract address on a given chain. Returns up to 10 pairs sorted ' +
            'by liquidity, with DEX, quote token, price, 24h volume, and pool URL. 0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                address: {
                    type: 'string',
                    description: 'Token contract address.',
                },
                chain: {
                    type: 'string',
                    enum: ALL_CHAIN_SLUGS,
                    description: 'Chain slug. Optional; if omitted, returns pairs from all chains where the token exists.',
                },
                limit: {
                    type: 'number',
                    description: 'Max number of pairs to return (default 10).',
                    default: 10,
                },
            },
            required: ['address'],
        },
    },
    {
        name: 'chaingpt_research_trending',
        description: 'Get the currently trending / boosted tokens on DexScreener. Useful for surfacing what is moving across ' +
            'chains right now. 0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                chain: {
                    type: 'string',
                    enum: ALL_CHAIN_SLUGS,
                    description: 'Restrict to a chain. Optional.',
                },
                limit: {
                    type: 'number',
                    description: 'Number of tokens to return (default 10, max 30).',
                    default: 10,
                },
            },
            required: [],
        },
    },
];
function formatPair(p, idx) {
    const lines = [];
    const prefix = idx !== undefined ? `${idx + 1}. ` : '';
    lines.push(`${prefix}${p.baseToken.symbol}/${p.quoteToken.symbol} on ${p.chainId} via ${p.dexId}`);
    if (p.priceUsd)
        lines.push(`   Price (USD):    $${Number(p.priceUsd).toPrecision(6)} per ${p.baseToken.symbol} (${p.baseToken.address})`);
    if (p.priceChange?.h24 !== undefined)
        lines.push(`   24h change:     ${p.priceChange.h24 >= 0 ? '+' : ''}${p.priceChange.h24.toFixed(2)}%`);
    if (p.volume?.h24 !== undefined)
        lines.push(`   24h volume:     $${formatLarge(p.volume.h24)}`);
    if (p.liquidity?.usd !== undefined)
        lines.push(`   Liquidity:      $${formatLarge(p.liquidity.usd)}`);
    if (p.marketCap !== undefined)
        lines.push(`   Market cap:     $${formatLarge(p.marketCap)}`);
    if (p.fdv !== undefined)
        lines.push(`   FDV:            $${formatLarge(p.fdv)}`);
    lines.push(`   Pair address:   ${p.pairAddress}`);
    if (p.url)
        lines.push(`   DexScreener:    ${p.url}`);
    return lines;
}
function formatLarge(n) {
    if (n >= 1e9)
        return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6)
        return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3)
        return `${(n / 1e3).toFixed(2)}K`;
    return n.toFixed(2);
}
export async function handleResearchTool(name, args) {
    if (!args) {
        return { content: [{ type: 'text', text: 'No arguments provided.' }] };
    }
    try {
        if (name === 'chaingpt_research_token') {
            const query = String(args.query || '').trim();
            if (!query)
                return { content: [{ type: 'text', text: 'Error: query is required.' }] };
            const chain = resolveChain(args.chain);
            const isAddress = isTokenAddress(query);
            const url = isAddress
                ? `${DEXSCREENER_BASE}/tokens/${query}`
                : `${DEXSCREENER_BASE}/search?q=${encodeURIComponent(query)}`;
            const res = await httpJson(url);
            let pairs = res.pairs ?? [];
            if (chain)
                pairs = pairs.filter((p) => p.chainId === chain.dexscreener);
            if (pairs.length === 0) {
                return {
                    content: [{
                            type: 'text',
                            text: `No DexScreener pairs found for "${query}"${chain ? ` on ${chain.name}` : ''}.`,
                        }],
                };
            }
            const found = pairs.length;
            pairs = pairs.filter((p) => pricesAsked(p, query));
            if (pairs.length === 0) {
                return {
                    content: [{
                            type: 'text',
                            text: `No price for "${query}"${chain ? ` on ${chain.name}` : ''}: the ${found} DexScreener pair(s) found only show prices of other tokens. ` +
                                (isAddress ? 'Use another price source.' : 'Ask again with the contract address.'),
                        }],
                };
            }
            // Sort by 24h volume desc, pick top
            pairs.sort((a, b) => (b.volume?.h24 ?? 0) - (a.volume?.h24 ?? 0));
            const top = pairs[0];
            const lines = [];
            lines.push(`Top result for "${query}":`);
            lines.push('');
            lines.push(...formatPair(top));
            if (pairs.length > 1) {
                lines.push('');
                lines.push(`(+${pairs.length - 1} more pairs — use chaingpt_research_pairs to enumerate.)`);
            }
            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
        if (name === 'chaingpt_research_pairs') {
            const address = String(args.address || '').trim();
            if (!address)
                return { content: [{ type: 'text', text: 'Error: address is required.' }] };
            const chain = resolveChain(args.chain);
            const limit = Math.min(Number(args.limit ?? 10), 30);
            const url = `${DEXSCREENER_BASE}/tokens/${address}`;
            const res = await httpJson(url);
            let pairs = res.pairs ?? [];
            if (chain)
                pairs = pairs.filter((p) => p.chainId === chain.dexscreener);
            if (pairs.length === 0) {
                return {
                    content: [{
                            type: 'text',
                            text: `No pairs found for ${address}${chain ? ` on ${chain.name}` : ''}.`,
                        }],
                };
            }
            pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
            pairs = pairs.slice(0, limit);
            const lines = [];
            lines.push(`Found ${pairs.length} pair(s) for ${address}, sorted by liquidity:`);
            lines.push('');
            pairs.forEach((p, i) => {
                lines.push(...formatPair(p, i));
                lines.push('');
            });
            return { content: [{ type: 'text', text: lines.join('\n').trim() }] };
        }
        if (name === 'chaingpt_research_trending') {
            const chain = resolveChain(args.chain);
            const limit = Math.min(Number(args.limit ?? 10), 30);
            const url = `https://api.dexscreener.com/token-boosts/latest/v1`;
            const res = await httpJson(url);
            const boosted = Array.isArray(res) ? res : [];
            let filtered = boosted;
            if (chain) {
                filtered = boosted.filter((b) => b.chainId === chain.dexscreener);
            }
            filtered = filtered.slice(0, limit);
            if (filtered.length === 0) {
                return {
                    content: [{
                            type: 'text',
                            text: `No trending tokens found${chain ? ` on ${chain.name}` : ''}.`,
                        }],
                };
            }
            // Enrich with live market data — a bare mint address with a truncated
            // marketing blurb is unactionable. DexScreener's batch tokens endpoint
            // accepts up to 30 comma-separated addresses per chain.
            const marketByAddr = new Map();
            const byChain = new Map();
            for (const b of filtered) {
                if (!b?.chainId || !b?.tokenAddress)
                    continue;
                const list = byChain.get(b.chainId) ?? [];
                list.push(b.tokenAddress);
                byChain.set(b.chainId, list);
            }
            await Promise.all([...byChain.entries()].map(async ([chainId, addrs]) => {
                try {
                    const pairs = await httpJson(`https://api.dexscreener.com/tokens/v1/${chainId}/${addrs.join(',')}`);
                    for (const p of Array.isArray(pairs) ? pairs : []) {
                        const key = `${chainId}:${String(p?.baseToken?.address ?? '').toLowerCase()}`;
                        // Keep the most liquid pair per token
                        const prev = marketByAddr.get(key);
                        if (!prev || Number(p?.liquidity?.usd ?? 0) > Number(prev?.liquidity?.usd ?? 0)) {
                            marketByAddr.set(key, p);
                        }
                    }
                }
                catch { /* enrichment is best-effort — fall back to the bare listing */ }
            }));
            const lines = [];
            lines.push(`Trending tokens${chain ? ` on ${chain.name}` : ''}:`);
            lines.push('');
            filtered.forEach((b, i) => {
                const m = marketByAddr.get(`${b.chainId}:${String(b.tokenAddress).toLowerCase()}`);
                const sym = m?.baseToken?.symbol ? ` ${m.baseToken.symbol}` : '';
                lines.push(`${i + 1}. [${b.chainId}]${sym} ${b.tokenAddress}`);
                if (m) {
                    const price = m.priceUsd ? `$${m.priceUsd}` : 'n/a';
                    const chg = m.priceChange?.h24 !== undefined ? `${m.priceChange.h24}%` : 'n/a';
                    const liq = m.liquidity?.usd ? `$${Math.round(Number(m.liquidity.usd)).toLocaleString('en-US')}` : 'n/a';
                    const vol = m.volume?.h24 ? `$${Math.round(Number(m.volume.h24)).toLocaleString('en-US')}` : 'n/a';
                    lines.push(`   Price ${price}   24h ${chg}   Liq ${liq}   Vol24h ${vol}`);
                }
                else {
                    lines.push(`   (no DexScreener pair data yet — likely very new; treat as high risk)`);
                }
                if (b.url)
                    lines.push(`   ${b.url}`);
            });
            lines.push('');
            lines.push('These are PAID boosts (promoted listings), not organic volume leaders — run chaingpt_risk_token before touching any of them.');
            lines.push('Tip: feed any tokenAddress into chaingpt_research_token for full market data.');
            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
        return { content: [{ type: 'text', text: `Unknown research tool: ${name}` }] };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`ChainGPT Research error: ${message}`);
    }
}
