import { publicFetch, publicJson, readBounded } from '../lib/public-url.js';
import { X402_VERSION, X402_TOKENS, chainIdForNetwork, buildTransferWithAuthorizationTypedData, encodeXPaymentHeader, decodeBase64Header, parseAccepts, formatAtomic, X402_NETWORK_CHAINID, } from '../lib/x402.js';
import { isAddress, verifyTypedData } from 'viem';
/**
 * Tier-7 x402 — Coinbase's HTTP 402 agentic-payment protocol. Custody-free:
 * the plugin builds the EIP-712 authorization the payer signs and sends the signed
 * payment to the URL that asked for it; it never holds a key. 0 ChainGPT credits.
 */
export const x402Tools = [
    {
        name: 'chaingpt_x402_decode',
        description: 'Decode an x402 challenge or header into human-readable terms. Accepts either a 402 response BODY (JSON with ' +
            'an accepts[] list of PaymentRequirements), or a base64 X-PAYMENT / X-PAYMENT-RESPONSE header value. Tells you ' +
            'what you would pay (amount, token, recipient, network, expiry) before you sign anything. No network calls. 0 credits.',
        inputSchema: {
            type: 'object',
            properties: {
                body: { type: 'object', description: '402 response JSON body (with accepts[]). Provide this OR header.' },
                header: { type: 'string', description: 'Base64 X-PAYMENT or X-PAYMENT-RESPONSE header value to decode.' },
            },
        },
    },
    {
        name: 'chaingpt_x402_build_payment',
        description: 'Build the UNSIGNED EIP-712 authorization for an x402 "exact" payment (EIP-3009 transferWithAuthorization, e.g. ' +
            'USDC on Base). Pass the chosen PaymentRequirements (from a 402 body) plus the payer address; get back the typed ' +
            'data to sign and its digest. A preview: to pay for a URL use chaingpt_x402_fetch, which sends the signed payment ' +
            'to that URL itself. Custody-free — the plugin never signs. 0 credits.',
        inputSchema: {
            type: 'object',
            properties: {
                from: { type: 'string', description: 'Payer EVM address (signs + is debited).' },
                requirements: { type: 'object', description: 'A single PaymentRequirements object (scheme/network/asset/payTo/maxAmountRequired/extra). From a 402 body.' },
                network: { type: 'string', description: 'Override network if not using `requirements` (e.g. "base", "base-sepolia").' },
                symbol: { type: 'string', description: 'Token symbol if not using `requirements` (e.g. "USDC"). Resolves the EIP-712 domain.' },
                payTo: { type: 'string', description: 'Recipient address if not using `requirements`.' },
                amount: { type: 'string', description: 'Human amount (e.g. "0.01") if not using `requirements`. Converted via token decimals.' },
                maxAmountRequired: { type: 'string', description: 'Atomic amount override (takes precedence over `amount`).' },
                maxAtomicAmount: { type: 'string', pattern: '^[0-9]+$', description: 'Your budget in atomic units. REQUIRED with `requirements` (the server sets the price there); a higher price is refused.' },
                validForSeconds: { type: 'number', minimum: 1, maximum: 3600, description: 'Authorization validity window from now (default 600s, max 3600).' },
            },
            required: ['from'],
        },
    },
    {
        name: 'chaingpt_x402_facilitator',
        description: 'Call an x402 facilitator endpoint over HTTP: "supported" (list chains/tokens/schemes), "verify" (check a ' +
            'payment payload against requirements), or "settle" (broadcast the authorization). The facilitator only ' +
            'broadcasts the signed authorization — it cannot change amount or destination. 0 ChainGPT credits.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['supported', 'verify', 'settle'], description: 'Which facilitator endpoint to call.' },
                facilitatorUrl: { type: 'string', description: 'Base URL of the facilitator (e.g. https://x402.org/facilitator). Required.' },
                paymentPayload: { type: 'object', description: 'The PaymentPayload (for verify/settle).' },
                paymentRequirements: { type: 'object', description: 'The PaymentRequirements the payload is being checked against (for verify/settle).' },
            },
            required: ['action', 'facilitatorUrl'],
        },
    },
    {
        name: 'chaingpt_x402_fetch',
        description: 'Fetch an x402-protected (HTTP 402) resource, custody-free. 2xx → returns the body. 402 → decodes ' +
            'the PaymentRequirements and (when `from` is given) builds the UNSIGNED EIP-3009 typed data the ' +
            'user signs in their own wallet; then re-call with the same url, the paymentId and the signature: the ' +
            'payment is sent to that URL only, once. The full agent-pays loop in one tool. ' +
            '0 ChainGPT credits (the payment itself is whatever the resource charges).',
        inputSchema: {
            type: 'object',
            properties: {
                url: { type: 'string', description: 'The x402-protected URL.' },
                method: { type: 'string', enum: ['GET', 'POST'], description: 'Default GET.', default: 'GET' },
                body: { type: 'string', description: 'Request body for POST (sent as application/json).' },
                from: { type: 'string', description: "Payer address (0x…). Enables building the unsigned typed data on a 402." },
                maxAtomicAmount: { type: 'string', pattern: '^[0-9]+$', description: 'Your budget in atomic token units. Required to build a payment for a 402: a price above it is refused.' },
                option: { type: 'integer', minimum: 0, description: 'Which payment option of the 402 answer to use, by its number in the list. Default: the first one that can be paid here. Set and confirm maxAtomicAmount again for the option chosen: another token can count in other units.' },
                paymentId: { type: 'string', pattern: '^0x[0-9a-fA-F]{64}$', description: 'From the 402 answer of this tool. With signature, completes the paid request.' },
                signature: { type: 'string', pattern: '^0x[0-9a-fA-F]+$', description: 'Signature of the typed data from the 402 answer. Sends the payment to the same url, method and body, once.' },
                maxBodyChars: { type: 'number', description: 'Truncate the response body in the output. Default 4000.', default: 4000 },
            },
            required: ['url'],
        },
    },
    {
        name: 'chaingpt_x402_create_requirements',
        description: 'Server-side helper: build a PaymentRequirements object + a complete 402 response body to monetize your own ' +
            'API endpoint with x402. You give price + recipient + network; it returns the JSON to serve with HTTP 402. 0 credits.',
        inputSchema: {
            type: 'object',
            properties: {
                network: { type: 'string', description: 'Network (e.g. "base", "base-sepolia").' },
                symbol: { type: 'string', description: 'Token symbol (e.g. "USDC"). Default USDC.' },
                amount: { type: 'string', description: 'Human price (e.g. "0.01").' },
                payTo: { type: 'string', description: 'Recipient address (your wallet).' },
                resource: { type: 'string', description: 'The URL/path being monetized.' },
                description: { type: 'string', description: 'Human description of what is being paid for.' },
                maxTimeoutSeconds: { type: 'number', description: 'Authorization timeout (default 60).' },
            },
            required: ['network', 'amount', 'payTo'],
        },
    },
];
function resolveToken(network, symbol) {
    const key = `${network}:${symbol.toUpperCase()}`;
    const token = X402_TOKENS[key];
    if (!token) {
        throw new Error(`No known EIP-3009 token for "${key}". Known: ${Object.keys(X402_TOKENS).join(', ')}. ` +
            `Pass full PaymentRequirements (with asset + extra.name/version) to use an arbitrary token.`);
    }
    return token;
}
function describeRequirements(r) {
    const sym = r.extra?.name ? '' : '';
    const known = Object.values(X402_TOKENS).find((t) => t.address.toLowerCase() === r.asset?.toLowerCase());
    const human = known ? `${formatAtomic(r.maxAmountRequired, known.decimals)} (${r.asset})` : `${r.maxAmountRequired} atomic of ${r.asset}`;
    return [
        `  scheme:   ${r.scheme}`,
        `  network:  ${r.network}`,
        `  pay:      ${human}${sym}`,
        `  payTo:    ${r.payTo}`,
        r.resource ? `  resource: ${r.resource}` : '',
        r.description ? `  desc:     ${r.description}` : '',
        r.maxTimeoutSeconds ? `  timeout:  ${r.maxTimeoutSeconds}s` : '',
    ].filter(Boolean).join('\n');
}
async function handleDecode(args) {
    if (args.header) {
        const decoded = decodeBase64Header(String(args.header));
        // Could be a PaymentPayload (X-PAYMENT) or a settlement response (X-PAYMENT-RESPONSE).
        if (decoded?.payload?.authorization) {
            const a = decoded.payload.authorization;
            return [
                `=== Decoded X-PAYMENT header ===`,
                `x402Version: ${decoded.x402Version}`,
                `scheme:      ${decoded.scheme}`,
                `network:     ${decoded.network}`,
                `from:        ${a.from}`,
                `to:          ${a.to}`,
                `value:       ${a.value} (atomic)`,
                `validAfter:  ${a.validAfter}`,
                `validBefore: ${a.validBefore} (${new Date(Number(a.validBefore) * 1000).toISOString()})`,
                `nonce:       ${a.nonce}`,
                `signature:   ${decoded.payload.signature?.slice(0, 18)}…`,
            ].join('\n');
        }
        return `=== Decoded header (JSON) ===\n${JSON.stringify(decoded, null, 2)}`;
    }
    const accepts = parseAccepts(args.body);
    if (accepts.length === 0)
        throw new Error('No PaymentRequirements found. Pass the 402 response `body` (with accepts[]) or a base64 `header`.');
    return [
        `=== x402 challenge — ${accepts.length} payment option(s) ===`,
        ...accepts.map((r, i) => `[${i}]\n${describeRequirements(r)}`),
        ``,
        `Next: chaingpt_x402_build_payment with the chosen requirements + your payer address.`,
    ].join('\n');
}
/**
 * Payments built for a 402 answer, by their nonce. The signature itself names no URL, so whoever holds it can spend it: this
 * record ties it to the request that was asked to pay, for one use. Kept after use until it expires, so that it can't be handed
 * to a facilitator either. In memory only: after a restart the caller starts again with a new, unsigned payment.
 */
const payments = new Map();
/** The resource named in the terms has to be the one fetched: a server could pass on terms it was given for something else. */
function sameResource(resource, url) {
    if (resource === undefined || resource === null || resource === '')
        return true;
    try {
        const named = new URL(String(resource), url);
        return named.host === url.host && named.pathname === url.pathname; // not the scheme: servers behind a proxy often say http
    }
    catch {
        return false;
    }
}
async function takePayment(args) {
    const payment = payments.get(String(args.paymentId ?? '').toLowerCase());
    if (!payment || Number(payment.authorization.validBefore) <= Date.now() / 1000) {
        throw new Error('No open payment with this paymentId (unknown, expired, or the server was restarted). If you already sent its signature, check whether it was settled before you pay again. Otherwise call again without paymentId and signature to get a new one.');
    }
    if (new URL(String(args.url)).href !== payment.url)
        throw new Error(`This payment belongs to ${payment.url} and is not sent anywhere else.`);
    const signature = String(args.signature);
    if (!await verifyTypedData({ ...payment.typedData, address: payment.authorization.from, signature })) {
        throw new Error('Signature does not match the original payment authorization.');
    }
    if (payment.used)
        throw new Error('This payment was already tried once. Check whether it was settled before you build a new one.');
    payment.used = true; // before the request: a lost answer may still have been settled
    return {
        payment,
        header: encodeXPaymentHeader({ x402Version: X402_VERSION, scheme: 'exact', network: payment.network, payload: { signature, authorization: payment.authorization } }),
    };
}
async function handleX402Fetch(args) {
    const maxBodyChars = Math.min(100_000, Math.max(200, Number(args.maxBodyChars ?? 4000)));
    if (args.xPaymentHeader !== undefined)
        throw new Error('xPaymentHeader is no longer accepted. Pass paymentId and signature; the header is built and sent here.');
    const paid = args.signature !== undefined || args.paymentId !== undefined ? await takePayment(args) : undefined;
    // A paid request repeats the one that was asked to pay, whatever else is passed now.
    const url = paid?.payment.url ?? String(args.url ?? '');
    const method = paid?.payment.method ?? (String(args.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET');
    const body = paid ? paid.payment.body : args.body !== undefined ? String(args.body) : undefined;
    const headers = { accept: 'application/json' };
    if (body !== undefined)
        headers['content-type'] = 'application/json';
    if (paid)
        headers['X-PAYMENT'] = paid.header;
    const mayStillSettle = paid ? ` The payment may still be settled until ${new Date(Number(paid.payment.authorization.validBefore) * 1000).toISOString()}: check before you pay again.` : '';
    // publicFetch never follows redirects: the https/public-host check covers this URL only, and X-PAYMENT must not travel on.
    const signal = AbortSignal.timeout(30_000);
    const res = await publicFetch(url, { method, headers, body, signal }, { httpsOnly: true }).catch((e) => {
        throw paid ? new Error(`The request with the signed payment did not complete (${e?.message ?? e}).${mayStillSettle}`) : e;
    });
    if (res.status >= 300 && res.status < 400) {
        return `HTTP ${res.status} redirect from ${url} to ${res.headers.get('location') ?? '(no Location)'} — not followed. Call x402_fetch on the target if you trust it.${mayStillSettle}`;
    }
    const bodyText = await readBounded(res, 1_000_000, signal).catch((e) => { throw paid ? new Error(`HTTP ${res.status}, but the answer could not be read (${e?.message ?? e}).${mayStillSettle}`) : e; });
    if (res.status !== 402) {
        return [
            `HTTP ${res.status}${paid ? ' (paid via X-PAYMENT)' : ''} — ${url}`,
            '',
            bodyText.slice(0, maxBodyChars) + (bodyText.length > maxBodyChars ? `\n… (${bodyText.length - maxBodyChars} more chars truncated)` : ''),
        ].join('\n');
    }
    if (paid)
        return `HTTP 402 from ${url}: the server did not accept the payment.${mayStillSettle}\n${bodyText.slice(0, 800)}`;
    // 402 — decode the challenge
    let challenge;
    try {
        challenge = JSON.parse(bodyText);
    }
    catch {
        return `HTTP 402 from ${url}, but the body is not valid x402 JSON:\n${bodyText.slice(0, 800)}`;
    }
    const accepts = Array.isArray(challenge.accepts) ? challenge.accepts : [];
    if (accepts.length === 0) {
        return `HTTP 402 from ${url} with no \`accepts\` entries — the server's x402 challenge is malformed.`;
    }
    // The caller's choice from the server's own list; otherwise an exact-scheme entry on a network we know how to price.
    const chosen = args.option === undefined ? undefined : Number.isInteger(args.option) ? accepts[args.option] : undefined;
    if (args.option !== undefined && !chosen)
        throw new Error(`option must be a number from 0 to ${accepts.length - 1}, as listed in the 402 answer.`);
    const req = chosen ?? accepts.find((r) => r.scheme === 'exact' && X402_NETWORK_CHAINID[r.network] !== undefined) ?? accepts[0];
    const lines = [];
    lines.push(`HTTP 402 Payment Required — ${url}`);
    lines.push('');
    lines.push(`Scheme:    ${req.scheme}    Network: ${req.network}`);
    lines.push(`Price:     ${req.maxAmountRequired} atomic units of ${req.asset}`);
    lines.push(`Pay to:    ${req.payTo}`);
    lines.push(`Valid for: ${req.maxTimeoutSeconds ?? 600}s`);
    if (accepts.length > 1) {
        lines.push(`Option:    ${accepts.indexOf(req)} of these; pass option=<number> for another one:`);
        accepts.forEach((r, i) => lines.push(`  [${i}] ${JSON.stringify([r?.scheme, r?.network, r?.maxAmountRequired, r?.asset, r?.payTo])}`));
    }
    lines.push('');
    if (!args.from) {
        lines.push('Pass `from` (the payer wallet address) and `maxAtomicAmount` (your budget) to get the UNSIGNED EIP-3009 typed data to sign.');
        lines.push('Flow: this tool (with from) → sign the typed data in your wallet → this tool again with paymentId and signature.');
        lines.push('');
        lines.push('--- Raw PaymentRequirements ---');
        lines.push(JSON.stringify(req, null, 2));
        return lines.join('\n');
    }
    if (args.maxAtomicAmount === undefined) {
        lines.push(`Pass maxAtomicAmount (your budget in atomic units, e.g. ${req.maxAmountRequired} to accept this price) to build the payment.`);
        return lines.join('\n');
    }
    const target = new URL(url);
    if (!sameResource(req.resource, target))
        throw new Error(`The terms are for another resource (${String(req.resource).slice(0, 200)}), not for ${url}; refusing to build the payment.`);
    // Build the unsigned payment for this exact challenge (custody-free — user signs).
    const built = await buildPayment({ from: String(args.from), requirements: req, maxAtomicAmount: args.maxAtomicAmount });
    for (const [id, p] of payments)
        if (Number(p.authorization.validBefore) <= Date.now() / 1000)
            payments.delete(id);
    payments.set(built.authorization.nonce, { ...built, url: target.href, method, body, used: false });
    lines.push(built.text);
    lines.push('');
    lines.push(`paymentId: ${built.authorization.nonce}`);
    lines.push(`After signing: chaingpt_x402_fetch url=${url} paymentId=<above> signature=<sig>. It is sent to this URL only, once.`);
    return lines.join('\n');
}
async function buildPayment(args) {
    const from = String(args.from);
    if (!isAddress(from))
        throw new Error(`from is not a valid EVM address: ${from}`);
    const req = args.requirements;
    const network = String(req?.network ?? args.network ?? 'base');
    const chainId = chainIdForNetwork(network);
    // Resolve token: prefer the requirements' asset+extra; else the symbol map.
    let token;
    let unknownNote = '';
    if (req?.asset && req.extra?.name && req.extra?.version) {
        const known = Object.values(X402_TOKENS).find((t) => t.address.toLowerCase() === req.asset.toLowerCase());
        token = { address: req.asset, name: req.extra.name, version: req.extra.version, decimals: known?.decimals ?? 0 };
        // Unknown token: show raw atomic units rather than guess decimals (a wrong guess misstates the price 10^n×).
        // Display only: token.name is the EIP-712 domain name and must stay exactly as the contract expects.
        if (!known)
            unknownNote = ' (unrecognised token: amounts shown in atomic units)';
    }
    else {
        token = resolveToken(network, String(args.symbol ?? 'USDC'));
    }
    const payTo = String(req?.payTo ?? args.payTo ?? '');
    if (!isAddress(payTo))
        throw new Error(`payTo (recipient) is not a valid EVM address: ${payTo}`);
    let atomic;
    if (req?.maxAmountRequired)
        atomic = req.maxAmountRequired;
    else if (args.maxAmountRequired)
        atomic = String(args.maxAmountRequired);
    else if (args.amount != null) {
        const [w, f = ''] = String(args.amount).split('.');
        if (f.length > token.decimals)
            throw new Error(`amount has more decimals than the token (${token.decimals}).`);
        atomic = (BigInt(w) * 10n ** BigInt(token.decimals) + BigInt((f.padEnd(token.decimals, '0')) || '0')).toString();
    }
    else {
        throw new Error('Provide an amount (via requirements.maxAmountRequired, maxAmountRequired, or amount).');
    }
    if (req && req.scheme !== 'exact')
        throw new Error('Only the exact EIP-3009 scheme is supported.');
    // The paying server chooses the price in `requirements`; the caller must state what it is willing to pay.
    if (req) {
        if (!/^[0-9]+$/.test(String(args.maxAtomicAmount ?? ''))) {
            throw new Error(`The server asks for ${req.maxAmountRequired} atomic units of ${req.asset}. Pass maxAtomicAmount (your budget, atomic units) to build this payment.`);
        }
        if (/^[0-9]+$/.test(String(req.maxAmountRequired)) && BigInt(req.maxAmountRequired) > BigInt(args.maxAtomicAmount)) {
            throw new Error(`Price ${req.maxAmountRequired} exceeds maxAtomicAmount ${args.maxAtomicAmount}; refusing to build the payment.`);
        }
    }
    if (!/^[0-9]+$/.test(atomic) || BigInt(atomic) <= 0n)
        throw new Error('Payment amount must be a positive atomic integer.');
    const now = Math.floor(Date.now() / 1000);
    // The server's maxTimeoutSeconds must not stretch a payment authorization beyond an hour.
    const validBefore = now + Math.min(3600, Number(args.validForSeconds ?? req?.maxTimeoutSeconds ?? 600));
    if (!Number.isSafeInteger(validBefore) || validBefore <= now)
        throw new Error('Invalid payment validity window.');
    const { typedData, digest, authorization } = buildTransferWithAuthorizationTypedData({
        token, chainId, from, to: payTo, value: atomic, validBefore,
    });
    // Serialize typed data with bigints as strings for display.
    const typedDataJson = JSON.stringify(typedData, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
    const text = [
        `=== x402 payment — UNSIGNED EIP-712 (sign this) ===`,
        `network:  ${network} (chainId ${chainId})`,
        `token:    ${token.name} v${token.version} @ ${token.address}${unknownNote}`,
        `pay:      ${formatAtomic(atomic, token.decimals)}  →  ${payTo}`,
        `from:     ${from}`,
        `expires:  ${new Date(validBefore * 1000).toISOString()}`,
        ``,
        `EIP-712 digest (what the signature commits to): ${digest}`,
        ``,
        `--- Typed data to sign (eth_signTypedData_v4) ---`,
        typedDataJson,
    ].join('\n');
    return { text, network, typedData, authorization };
}
async function handleBuildPayment(args) {
    if (args.signature !== undefined || args.authorization !== undefined) {
        throw new Error('Signed payments are only sent by chaingpt_x402_fetch, to the URL that asked for them. Start there with url, from and maxAtomicAmount.');
    }
    return `${(await buildPayment(args)).text}\n\nPreview only. To pay for a URL, start with chaingpt_x402_fetch: it builds the payment for that URL and sends it there once signed.`;
}
async function handleFacilitator(args) {
    const base = String(args.facilitatorUrl).replace(/\/+$/, '');
    if (!/^https:\/\//.test(base))
        throw new Error('facilitatorUrl must be https://');
    const action = String(args.action);
    if (action === 'supported') {
        const res = await publicJson(`${base}/supported`, { method: 'GET' });
        return `=== facilitator /supported ===\n${JSON.stringify(res, null, 2)}`;
    }
    if (action === 'verify' || action === 'settle') {
        if (!args.paymentPayload || !args.paymentRequirements) {
            throw new Error(`${action} requires both paymentPayload and paymentRequirements.`);
        }
        if (payments.has(String(args.paymentPayload?.payload?.authorization?.nonce).toLowerCase())) {
            throw new Error('This payment was built here for a URL and is only sent there, by chaingpt_x402_fetch. verify and settle are for payments you receive.');
        }
        const res = await publicJson(`${base}/${action}`, {
            method: 'POST',
            body: { paymentPayload: args.paymentPayload, paymentRequirements: args.paymentRequirements },
        });
        return `=== facilitator /${action} ===\n${JSON.stringify(res, null, 2)}`;
    }
    throw new Error(`Unknown facilitator action "${action}". Use supported | verify | settle.`);
}
async function handleCreateRequirements(args) {
    const network = String(args.network);
    const chainId = chainIdForNetwork(network);
    const token = resolveToken(network, String(args.symbol ?? 'USDC'));
    const payTo = String(args.payTo);
    if (!isAddress(payTo))
        throw new Error(`payTo is not a valid EVM address: ${payTo}`);
    const [w, f = ''] = String(args.amount).split('.');
    if (f.length > token.decimals)
        throw new Error(`amount has more decimals than the token (${token.decimals}).`);
    const atomic = (BigInt(w) * 10n ** BigInt(token.decimals) + BigInt(f.padEnd(token.decimals, '0') || '0')).toString();
    const requirements = {
        scheme: 'exact',
        network,
        maxAmountRequired: atomic,
        resource: args.resource ? String(args.resource) : undefined,
        description: args.description ? String(args.description) : undefined,
        mimeType: 'application/json',
        payTo,
        maxTimeoutSeconds: Number(args.maxTimeoutSeconds ?? 60),
        asset: token.address,
        extra: { name: token.name, version: token.version },
    };
    const body = { x402Version: X402_VERSION, accepts: [requirements], error: 'X-PAYMENT header is required' };
    return [
        `=== x402 PaymentRequirements (serve with HTTP 402) — chainId ${chainId} ===`,
        `Price: ${args.amount} ${String(args.symbol ?? 'USDC').toUpperCase()} → ${payTo}`,
        ``,
        `--- 402 response body ---`,
        JSON.stringify(body, null, 2),
    ].join('\n');
}
export async function handleX402Tool(name, args) {
    let text;
    const a = args ?? {};
    try {
        if (name === 'chaingpt_x402_decode')
            text = await handleDecode(a);
        else if (name === 'chaingpt_x402_build_payment')
            text = await handleBuildPayment(a);
        else if (name === 'chaingpt_x402_facilitator')
            text = await handleFacilitator(a);
        else if (name === 'chaingpt_x402_fetch')
            text = await handleX402Fetch(a);
        else if (name === 'chaingpt_x402_create_requirements')
            text = await handleCreateRequirements(a);
        else
            throw new Error(`Unknown x402 tool: ${name}`);
    }
    catch (e) {
        text = `Error in ${name}: ${e?.message ?? e}`;
    }
    return { content: [{ type: 'text', text }] };
}
