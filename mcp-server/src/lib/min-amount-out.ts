// The least a swap or bridge may pay out, stated by the caller. A provider's answer supplies both its quote and the
// transaction, so a minimum worked out from that quote falls with it; this one doesn't.
export const MIN_AMOUNT_OUT = {
  type: 'string',
  pattern: '^[1-9][0-9]*$',
  description:
    'The least output you accept, as a whole number of the output token\'s smallest unit (e.g. "349000000" = 349 USDC). ' +
    'Work it out from a price that does NOT come from this provider (e.g. chaingpt_research_token), never from its quote.',
} as const;

export function minAmountOut(args: Record<string, unknown>): bigint {
  if (typeof args.minAmountOut !== 'string' || !/^[1-9]\d{0,77}$/.test(args.minAmountOut)) {
    throw new Error('minAmountOut is required: the least output you accept, as a whole number of the output token\'s smallest unit, worked out from a price that does not come from this provider.');
  }
  return BigInt(args.minAmountOut);
}

/** Throws when what the payload guarantees is less than the caller's minimum. */
export function requireAtLeast(guaranteed: bigint, minimum: bigint, provider: string): void {
  if (guaranteed < minimum) {
    throw new Error(`${provider} guarantees ${guaranteed} base units of the output token, less than your minAmountOut of ${minimum}; refusing to build it.`);
  }
}
