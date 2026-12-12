import { decodeFunctionData, parseAbi } from 'viem';
import { readReservations } from './signing-journal.js';
const ERC20 = parseAbi(['function transfer(address to,uint256 amount)', 'function approve(address spender,uint256 amount)']);
export function evmAssetSpends(chain, to, data, value, policy) {
    if (policy.unrestricted === true || data === '0x' || data === '')
        return [];
    if (value !== 0n)
        throw new Error('Restricted signing refuses opaque payable contract calls. Use external signing.');
    let call;
    try {
        call = decodeFunctionData({ abi: ERC20, data: data });
    }
    catch {
        throw new Error('Restricted signing supports only native transfers and exact ERC-20 transfer/approve calls. Use external signing for opaque protocol calls.');
    }
    if (data.length !== 138)
        throw new Error('Non-canonical token calldata refused.');
    const [recipient, amount] = call.args;
    if (call.functionName === 'approve' && amount === (1n << 256n) - 1n)
        throw new Error('Unlimited approvals are refused in restricted mode.');
    return [{ asset: `${chain}:${to.toLowerCase()}`, recipient: recipient.toLowerCase(), amount: amount.toString() }];
}
// Security scan H097-csf_e1ec95ce, C10 row 727: an RPC's eth_getCode answer is not authority (a lying or lagging node, or a
// contract deployed at the address before inclusion). A restricted native transfer goes only to a recipient the admin
// classified as a native recipient (allowedNativeRecipients). allowedToAddresses is not enough: it also lists contracts
// (routers, pools), and a false "no code" answer for one of them would turn a value call into its fallback. Code
// reported there, or no clear answer, still refuses.
export function checkNativeRecipient(to, code, policy) {
    if (policy.unrestricted === true)
        return;
    if (!policy.allowedNativeRecipients?.some(a => a.toLowerCase() === to.toLowerCase()))
        throw new Error('Restricted native transfers need the recipient listed in allowedNativeRecipients; allowedToAddresses or an RPC no-code answer does not authorize a value call.');
    if (code !== '0x')
        throw new Error('Restricted signing refuses opaque contract fallback calls.');
}
export function checkAssetLimits(chain, spends, policy, activityFile) {
    if (policy.unrestricted === true)
        return;
    const records = readReservations(activityFile);
    for (const spend of spends) {
        const rule = policy.assetLimits?.find(r => r.chain === chain && `${chain}:${r.asset}` === spend.asset);
        if (!rule || !rule.allowedRecipients.includes(spend.recipient))
            throw new Error('Token or recipient is not explicitly authorized by assetLimits.');
        const amount = BigInt(spend.amount);
        const cutoff = Date.now() - 86400000;
        const used = records.filter(r => r.state !== 'confirmed' || Date.parse(r.ts) >= cutoff)
            .flatMap(r => r.assets).filter(a => a.asset === spend.asset).reduce((n, a) => n + BigInt(a.amount), 0n);
        const current = spends.filter(a => a.asset === spend.asset).reduce((n, a) => n + BigInt(a.amount), 0n);
        if (current > BigInt(rule.maxTxAmount) || used + current > BigInt(rule.maxDailyAmount))
            throw new Error('Token spending limit exceeded.');
    }
}
