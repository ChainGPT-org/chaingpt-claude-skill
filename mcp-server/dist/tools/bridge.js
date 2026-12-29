import { encodeFunctionData, parseUnits } from 'viem';
import { resolveChain } from '../lib/chains.js';
import { httpJson } from '../lib/http.js';
import { MIN_AMOUNT_OUT, minAmountOut, requireAtLeast } from '../lib/min-amount-out.js';
/**
 * Tier-6.1 cross-chain bridging. Custody-free.
 *
 * Across Protocol v3 is the highest-volume intent-based bridge by quote count.
 * https://docs.across.to/reference/api-reference
 *
 * Flow:
 *   1. chaingpt_bridge_quote — suggested fees + fill-time estimate
 *   2. chaingpt_bridge_build_deposit_tx — unsigned `depositV3` tx for the user's wallet
 *   3. user signs externally, broadcasts the deposit on origin chain
 *   4. relayer fills the destination side ~seconds later
 *
 * Token approval to the SpokePool contract is required before depositV3 if the
 * input token is ERC-20 (not native). Same chaingpt_dex_approve_tx flow.
 */
const ACROSS_BASE = 'https://app.across.to/api';
const ACROSS_CHAINS = ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon', 'bsc', 'avalanche', 'blast', 'linea', 'scroll'];
// Origin SpokePools from docs.across.to/reference/contract-addresses (checked 2026-11-01). The quote API's
// spokePoolAddress is what users approve and send funds to, so it must match one of these exactly.
const SPOKE_POOLS = {
    ethereum: '0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5',
    base: '0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64',
    arbitrum: '0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A',
    optimism: '0x6f26Bf09B1C792e3228e5467807a900A503c0281',
    polygon: '0x9295ee1d8C5b022Be115A2AD3c30C72E34e7F096',
    bsc: '0x4e8E101924eDE233C13e2D8622DC8aED2872d505',
    avalanche: '0xFE9D541c92E4e90437C7152A00244886dE37a658',
    linea: '0x7E63A5f1a8F0B4d0934B2f2327DAED3F6bb2ee75',
};
// Across SpokePool v3 depositV3 ABI
const SPOKE_POOL_ABI = [
    {
        type: 'function',
        name: 'depositV3',
        stateMutability: 'payable',
        inputs: [
            { name: 'depositor', type: 'address' },
            { name: 'recipient', type: 'address' },
            { name: 'inputToken', type: 'address' },
            { name: 'outputToken', type: 'address' },
            { name: 'inputAmount', type: 'uint256' },
            { name: 'outputAmount', type: 'uint256' },
            { name: 'destinationChainId', type: 'uint256' },
            { name: 'exclusiveRelayer', type: 'address' },
            { name: 'quoteTimestamp', type: 'uint32' },
            { name: 'fillDeadline', type: 'uint32' },
            { name: 'exclusivityDeadline', type: 'uint32' },
            { name: 'message', type: 'bytes' },
        ],
        outputs: [],
    },
];
export const bridgeTools = [
    {
        name: 'chaingpt_bridge_quote',
        description: 'Get a cross-chain bridge quote via Across Protocol v3. Returns fees (capital + gas + LP), estimated ' +
            'fill time, and SpokePool addresses. Covers all major EVM mainnets (Ethereum, Base, Arbitrum, Optimism, ' +
            'Polygon, BSC, Avalanche, Blast, Linea, Scroll). Read-only. 0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                inputToken: { type: 'string', description: 'Token contract on the origin chain (0x…).' },
                outputToken: { type: 'string', description: 'Token contract on the destination chain (0x…).' },
                originChain: { type: 'string', enum: ACROSS_CHAINS, description: 'Origin chain slug.' },
                destinationChain: { type: 'string', enum: ACROSS_CHAINS, description: 'Destination chain slug.' },
                amount: { type: 'string', description: 'Amount to bridge as decimal string, e.g. "100".' },
                decimals: { type: 'number', description: 'Token decimals (USDC=6, most ERC-20s=18).' },
            },
            required: ['inputToken', 'outputToken', 'originChain', 'destinationChain', 'amount', 'decimals'],
        },
    },
    {
        name: 'chaingpt_bridge_build_deposit_tx',
        description: 'Build an UNSIGNED Across V3 depositV3 transaction for the user\'s wallet to sign + broadcast on the ' +
            'origin chain. Pre-requisite: the user must have approved the SpokePool contract to spend the input ' +
            'token (use chaingpt_dex_approve_tx with spender=<spokePoolAddress from quote>). Requires ' +
            '`acknowledgeMainnet: true`. 0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                inputToken: { type: 'string' },
                outputToken: { type: 'string' },
                originChain: { type: 'string', enum: ACROSS_CHAINS },
                destinationChain: { type: 'string', enum: ACROSS_CHAINS },
                amount: { type: 'string' },
                decimals: { type: 'number' },
                depositor: { type: 'string', description: 'Signer address on the origin chain.' },
                minAmountOut: MIN_AMOUNT_OUT,
                recipient: { type: 'string', description: 'Recipient on the destination chain. Default: depositor.' },
                fillDeadlineMinutes: {
                    type: 'number',
                    description: 'How long the deposit is valid before it can be refunded. Default 240 (4h).',
                    default: 240,
                },
                acknowledgeMainnet: { type: 'boolean' },
            },
            required: ['inputToken', 'outputToken', 'originChain', 'destinationChain', 'amount', 'decimals', 'depositor', 'minAmountOut'],
        },
    },
    {
        name: 'chaingpt_bridge_status',
        description: 'Check the status of an Across bridge deposit by transaction hash. Returns whether the deposit was ' +
            'observed on origin chain and whether the corresponding fill landed on destination. Read-only. ' +
            '0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                depositTxHash: { type: 'string', description: 'The origin-chain deposit transaction hash.' },
                originChain: { type: 'string', enum: ACROSS_CHAINS },
            },
            required: ['depositTxHash', 'originChain'],
        },
    },
];
function formatFeeBps(pct) {
    // Across returns 18-decimal fixed-point. 100000000000000 = 0.0001 = 0.01% = 1 bps.
    const bps = Number(BigInt(pct) / 10n ** 12n) / 100;
    return `${bps.toFixed(2)} bps`;
}
function formatAmount(raw, decimals, decimalsToShow = 4) {
    const wei = BigInt(raw);
    const div = 10n ** BigInt(decimals);
    const whole = wei / div;
    const frac = wei % div;
    const fracStr = frac.toString().padStart(decimals, '0').slice(0, decimalsToShow);
    return `${whole}.${fracStr}`;
}
export async function handleBridgeTool(name, args) {
    if (!args)
        return { content: [{ type: 'text', text: 'No arguments provided.' }] };
    try {
        if (name === 'chaingpt_bridge_quote' || name === 'chaingpt_bridge_build_deposit_tx') {
            const inputToken = String(args.inputToken);
            const outputToken = String(args.outputToken);
            const originChainSlug = String(args.originChain);
            const destChainSlug = String(args.destinationChain);
            const originChain = resolveChain(originChainSlug);
            const destChain = resolveChain(destChainSlug);
            if (!originChain?.chainId || !destChain?.chainId) {
                return { content: [{ type: 'text', text: `Unsupported chain pair: ${originChainSlug} → ${destChainSlug}` }] };
            }
            if (originChain.chainId === destChain.chainId) {
                return { content: [{ type: 'text', text: 'Origin and destination chains must differ for bridging.' }] };
            }
            const decimals = Number(args.decimals);
            const amountRaw = parseUnits(String(args.amount), decimals);
            if (name === 'chaingpt_bridge_build_deposit_tx' && args.acknowledgeMainnet !== true) {
                return {
                    content: [{
                            type: 'text',
                            text: `⚠ Mainnet bridge refused. To bridge ${args.amount} on ${originChain.name} → ${destChain.name}, ` +
                                `pass acknowledgeMainnet: true. Bridges are NOT trustless rollbacks — once the deposit lands, ` +
                                `funds are committed to the relayer fill. Before flipping the flag:\n` +
                                `  1. Run chaingpt_bridge_quote with the same params to see fees + fill time.\n` +
                                `  2. Confirm the SpokePool approval is in place (chaingpt_dex_approve_tx).\n` +
                                `  3. Confirm depositor + recipient addresses match what you control.\n` +
                                `Then re-call with acknowledgeMainnet: true.`,
                        }],
                };
            }
            const floor = name === 'chaingpt_bridge_build_deposit_tx' ? minAmountOut(args) : 0n;
            // Fetch quote — needed for both quote tool and build-tx tool (gives us spokePoolAddress + fees + outputAmount)
            const url = `${ACROSS_BASE}/suggested-fees?` +
                new URLSearchParams({
                    inputToken,
                    outputToken,
                    originChainId: String(originChain.chainId),
                    destinationChainId: String(destChain.chainId),
                    amount: amountRaw.toString(),
                });
            const quote = await httpJson(url);
            const pinned = SPOKE_POOLS[String(args.originChain)];
            if (quote?.spokePoolAddress && quote.spokePoolAddress.toLowerCase() !== pinned?.toLowerCase()) {
                throw new Error(pinned
                    ? `Across returned SpokePool ${quote.spokePoolAddress} for ${args.originChain}, not the published ${pinned}. Refusing.`
                    : `No verified Across SpokePool is pinned for ${args.originChain}; refusing to build an approval or deposit to an unverified address.`);
            }
            if (!quote || quote.message || !quote.spokePoolAddress) {
                return {
                    content: [{
                            type: 'text',
                            text: `Across quote error: ${JSON.stringify(quote, null, 2).slice(0, 600)}`,
                        }],
                };
            }
            const inputAmount = amountRaw;
            const relayFeeTotal = BigInt(quote.relayFeeTotal ?? quote.totalRelayFee?.total ?? '0');
            const lpFeeTotal = BigInt(quote.lpFee?.total ?? '0');
            // Prefer the API's authoritative outputAmount. Fallback math note:
            // Across v3's relayFeeTotal/totalRelayFee already INCLUDES the LP fee —
            // subtracting a separately-computed LP fee again double-counts it
            // (prior bug; LP fee stays as a display-only component below).
            const outputAmount = quote.outputAmount !== undefined
                ? BigInt(quote.outputAmount)
                : inputAmount - relayFeeTotal;
            if (outputAmount <= 0n) {
                return {
                    content: [{
                            type: 'text',
                            text: `Across bridge refused: relay fee (${relayFeeTotal}) + LP fee (${lpFeeTotal}) ≥ input ` +
                                `(${inputAmount}). Output would be ${outputAmount} (non-positive). Increase the input ` +
                                `amount or pick a less-loaded route.`,
                        }],
                };
            }
            const lines = [];
            lines.push(`${name === 'chaingpt_bridge_build_deposit_tx' ? 'Bridge transaction' : 'Bridge quote'} — ${originChain.name} → ${destChain.name}`);
            lines.push('');
            lines.push(`Input:                ${formatAmount(inputAmount.toString(), decimals)} ${inputToken}`);
            lines.push(`Expected output:      ${formatAmount(outputAmount.toString(), decimals)} ${outputToken}`);
            lines.push(`Relay fee (incl. LP): ${formatAmount(relayFeeTotal.toString(), decimals)}  (${formatFeeBps(quote.relayFeePct ?? '0')})`);
            lines.push(`  of which LP fee:    ${formatAmount(lpFeeTotal.toString(), decimals)}  (${formatFeeBps(quote.lpFeePct ?? '0')})`);
            lines.push(`Fill time (est):      ~${quote.estimatedFillTimeSec ?? '?'}s`);
            lines.push(`SpokePool (origin):   ${quote.spokePoolAddress}`);
            lines.push(`Quote block:          ${quote.quoteBlock}`);
            if (name === 'chaingpt_bridge_quote') {
                lines.push('');
                lines.push('Next:');
                lines.push(`  1. chaingpt_dex_approve_tx token=${inputToken} spender=${quote.spokePoolAddress} acknowledgeMainnet=true (if ERC-20)`);
                lines.push('  2. chaingpt_bridge_build_deposit_tx (same params + acknowledgeMainnet: true)');
                return { content: [{ type: 'text', text: lines.join('\n') }] };
            }
            // Build the unsigned depositV3 tx. outputAmount goes into it as the amount the relayer must pay out.
            requireAtLeast(outputAmount, floor, 'Across');
            const depositor = String(args.depositor);
            const recipient = (args.recipient || depositor);
            const fillDeadlineMin = Number(args.fillDeadlineMinutes ?? 240);
            const now = Math.floor(Date.now() / 1000);
            const fillDeadline = now + fillDeadlineMin * 60;
            const exclusivityDeadline = Number(quote.exclusivityDeadline ?? 0);
            const exclusivityAbs = exclusivityDeadline > 0 ? now + exclusivityDeadline : 0;
            const data = encodeFunctionData({
                abi: SPOKE_POOL_ABI,
                functionName: 'depositV3',
                args: [
                    depositor,
                    recipient,
                    inputToken,
                    outputToken,
                    inputAmount,
                    outputAmount,
                    BigInt(destChain.chainId),
                    (quote.exclusiveRelayer ?? '0x0000000000000000000000000000000000000000'),
                    Number(quote.timestamp ?? now),
                    fillDeadline,
                    exclusivityAbs,
                    '0x',
                ],
            });
            // Native-coin bridging requires the value to equal inputAmount; ERC-20 sets value=0
            const isNative = inputToken.toLowerCase() === '0x0000000000000000000000000000000000000000' ||
                inputToken.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
            const value = isNative ? inputAmount : 0n;
            const tx = {
                chainId: originChain.chainId,
                to: quote.spokePoolAddress,
                data,
                value: '0x' + value.toString(16),
            };
            lines.push('');
            lines.push(`Depositor:            ${depositor}`);
            lines.push(`Recipient:            ${recipient}`);
            lines.push(`Fill deadline:        ${fillDeadlineMin}min`);
            lines.push('');
            lines.push('--- Unsigned transaction (paste into your wallet) ---');
            lines.push(JSON.stringify(tx, null, 2));
            lines.push('');
            lines.push('Sign on the ORIGIN chain. Once mined, the relayer will fill on destination within ~seconds.');
            lines.push(`Track with: chaingpt_bridge_status depositTxHash=<hash> originChain=${originChainSlug}`);
            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
        if (name === 'chaingpt_bridge_status') {
            const hash = String(args.depositTxHash);
            const originChain = resolveChain(String(args.originChain));
            if (!originChain?.chainId) {
                return { content: [{ type: 'text', text: 'Unsupported origin chain.' }] };
            }
            const url = `${ACROSS_BASE}/deposit/status?originChainId=${originChain.chainId}&depositTxHash=${hash}`;
            try {
                const status = await httpJson(url);
                const lines = [
                    `Across deposit status — ${hash}`,
                    '',
                    `Origin chain:    ${originChain.name}`,
                    `Status:          ${status.status ?? 'unknown'}`,
                    status.depositId !== undefined ? `Deposit id:      ${status.depositId}` : '',
                    status.fillTxHash ? `Fill tx hash:    ${status.fillTxHash}` : '',
                    status.destinationChainId ? `Filled on:       chainId ${status.destinationChainId}` : '',
                ].filter(Boolean);
                return { content: [{ type: 'text', text: lines.join('\n') }] };
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                return {
                    content: [{
                            type: 'text',
                            text: `Across status check failed: ${msg}\n` +
                                `Deposit may not yet be indexed (Across indexer can lag ~30s). ` +
                                `Alternatively, check the SpokePool event logs directly on the destination chain.`,
                        }],
                };
            }
        }
        return { content: [{ type: 'text', text: `Unknown bridge tool: ${name}` }] };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`ChainGPT Bridge error: ${message}`);
    }
}
