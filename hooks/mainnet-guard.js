#!/usr/bin/env node
/**
 * PreToolUse mainnet guard.
 *
 * A deterministic confirmation layer OUTSIDE the model: even a fully
 * prompt-injected agent cannot acknowledge its own mainnet action, because
 * this hook forces Claude Code's permission prompt for the moments that
 * move (or arm) real funds:
 *
 *   1. chaingpt_agent_wallet_*sign_and_send — the agent-wallet signer (ERC-4337 session key)
 *   2. any tx-building / order tool called WITH acknowledgeMainnet: true
 *      (the unsigned tx is about to be handed to a wallet for signing)
 *
 * Everything else (reads, quotes, refused/ack-less calls) passes through
 * untouched, so the guard adds zero friction to research flows.
 *
 * Opt out: CHAINGPT_GUARD=off
 * Strict mode: CHAINGPT_GUARD=strict also asks on EIP-712 order-signing
 * payload builders (Hyperliquid / Polymarket / CoW) even without an ack flag.
 */

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let out = {};
  try {
    const mode = (process.env.CHAINGPT_GUARD || 'on').toLowerCase();
    if (mode === 'off') {
      process.stdout.write('{}');
      return;
    }
    const evt = JSON.parse(raw || '{}');
    if (!evt || typeof evt !== 'object' || Array.isArray(evt) || typeof evt.tool_name !== 'string' || !evt.tool_name || !evt.tool_input || typeof evt.tool_input !== 'object' || Array.isArray(evt.tool_input)) throw new Error('Malformed hook event.');
    const tool = String(evt.tool_name || '');
    const input = evt.tool_input || {};

    // Catch-all: ANY agent-wallet signer (including chains added later) asks; specific branches below only refine the reason.
    const isAgentSend = /chaingpt_agent_wallet_\w*sign_and_send$/.test(tool);
    const isAgent4337Send = /chaingpt_agent_wallet_4337_sign_and_send$/.test(tool);
    const isSubmitUserOp = /chaingpt_aa_submit_userop$/.test(tool);
    const hasAck = input && input.acknowledgeMainnet === true;
    const isOrderSigner =
      /chaingpt_(hl_place_order_payload|hl_submit_signed_action|pm_place_order_payload|pm_submit_signed_order|dex_cow_create_order|dex_cow_submit_signed_order)$/.test(
        tool
      );

    // A signed x402 payment can be settled by whoever receives it: the merchant (x402_fetch) or any facilitator
    // (verify as well as settle), so every hand-off of one asks.
    const isSignedX402 =
      (/chaingpt_x402_fetch$/.test(tool) && [input.signature, input.paymentId, input.xPaymentHeader].some((v) => v !== undefined && v !== null && String(v).trim() !== '')) ||
      (/chaingpt_x402_facilitator$/.test(tool) && (input.action === 'settle' || input.paymentPayload !== undefined));

    let ask = false;
    let why = '';
    if (isSignedX402) {
      ask = true;
      const req = input.paymentRequirements && typeof input.paymentRequirements === 'object' ? input.paymentRequirements : {};
      const dest = String(input.url || input.facilitatorUrl || '?').slice(0, 80);
      why = `A SIGNED x402 payment is about to be sent to ${dest}${req.payTo ? ` (pay ${req.maxAmountRequired || '?'} of ${req.asset || '?'} on ${req.network || '?'} to ${req.payTo})` : ''}. The recipient can settle it: confirm that the amount and payee${req.payTo ? '' : ' shown with the unsigned payment'} are what you intend.`;
    } else if (isAgent4337Send) {
      ask = true;
      why = `Agent session key is about to act through smart account ${input.account || '?'} on ${input.chain || '?'}: target=${input.target || '?'}, value=${input.valueWei || '0'} wei, memo=${input.memo || '(none)'}. Local policy + on-chain session caps both apply; this prompt is the human layer on top.`;
    } else if (isSubmitUserOp) {
      ask = true;
      why = `A SIGNED userOperation is about to be submitted to a bundler (${(input.bundlerUrl || '?').slice(0, 60)}). Confirm the signed payload is the grant/op you intended.`;
    } else if (isAgentSend) {
      ask = true;
      const v = input.valueWei ? `${input.valueWei} wei` : 'contract call (no native value)';
      why = `Agent wallet is about to SIGN AND BROADCAST autonomously on ${input.chain || '?'}: to=${input.to || '?'}, value=${v}, memo=${input.memo || '(none)'}. The policy gate has its own checks; this prompt is the human layer on top.`;
    } else if (hasAck) {
      ask = true;
      why = `${tool.replace(/^.*__/, '')} was called with acknowledgeMainnet: true — the next step is signing real funds on mainnet. Confirm the asset, amount, and destination are what you intend.`;
    } else if (isOrderSigner) {
      ask = true;
      why = `${tool.replace(/^.*__/, '')} builds/submits a real-money order payload (strict guard mode).`;
    }

    if (ask) {
      out = {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason: why,
        },
      };
    }
  } catch {
    // A broken guard must not silently remove the confirmation layer.
    out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Mainnet guard could not validate this request.' } };
  }
  process.stdout.write(JSON.stringify(out));
});
