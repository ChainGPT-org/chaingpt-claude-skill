import { jsonRpcFallback } from './http.js';
import { toEventSelector } from 'viem';
type Proof = (rpc: string[]) => Promise<string | null>; // the block hash one node vouches for, or null
const hostOf = (url: string) => new URL(url).hostname.toLowerCase();
/** Without two hosts a hold could never be released, so nothing is signed there in the first place. */
export const canConfirm = (rpcs: string[]): boolean => new Set(rpcs.map(hostOf)).size >= 2;
/**
 * An inclusion/confirmation timeout must not release a pending safety hold, and neither may one node on its own word: two
 * different hosts have to name the same finalized block, and no node another one. Each address is asked on its own; several
 * on one host count as one. With fewer hosts, or nodes without finalized-block support, the hold stays for administrator
 * recovery.
 */
async function agreed(rpcs: string[], proof: Proof): Promise<boolean> {
  if (!canConfirm(rpcs)) return false;
  const answers = await Promise.all(rpcs.map(async (url) => ({ host: hostOf(url), block: await proof([url]).catch(() => null) })));
  const proofs = answers.filter(({ block }) => block !== null);
  return new Set(proofs.map(({ host }) => host)).size >= 2 && new Set(proofs.map(({ block }) => block)).size === 1;
}

export async function finalizedEvmReceipt(rpcs: string[], hash: string): Promise<boolean> {
  try {
    return await agreed(rpcs, async (rpc) => finalizedBlock(rpc, hash, await jsonRpcFallback<any>(rpc, 'eth_getTransactionReceipt', [hash])));
  } catch { return false; }
}

async function finalizedBlock(rpcs: string[], hash: string, receipt: any): Promise<string | null> {
  if (receipt?.transactionHash?.toLowerCase() !== hash.toLowerCase() || !receipt.blockNumber || !receipt.blockHash) return null;
  const finalized = await jsonRpcFallback<any>(rpcs, 'eth_getBlockByNumber', ['finalized', false]);
  if (!finalized?.number || BigInt(finalized.number) < BigInt(receipt.blockNumber)) return null;
  const block = await jsonRpcFallback<any>(rpcs, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
  return typeof block?.hash === 'string' && block.hash.toLowerCase() === receipt.blockHash.toLowerCase() ? block.hash.toLowerCase() : null;
}

/** A bundler response alone cannot bind a user operation to an included transaction. */
export async function finalizedUserOperationReceipt(rpcs: string[], userOpHash: string, entryPoint: string, bundlerReceipt: any): Promise<boolean> {
  try {
    const hash = bundlerReceipt?.receipt?.transactionHash;
    if (typeof hash !== 'string' || bundlerReceipt?.userOpHash?.toLowerCase() !== userOpHash.toLowerCase()) return false;
    const event = toEventSelector('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)');
    return await agreed(rpcs, async (rpc) => {
      const receipt = await jsonRpcFallback<any>(rpc, 'eth_getTransactionReceipt', [hash]);
      if (!Array.isArray(receipt?.logs) || !receipt.logs.some((log: any) =>
        log.removed !== true && log.address?.toLowerCase() === entryPoint.toLowerCase() &&
        log.topics?.[0]?.toLowerCase() === event && log.topics?.[1]?.toLowerCase() === userOpHash.toLowerCase()
      )) return null;
      return finalizedBlock(rpc, hash, receipt);
    });
  } catch { return false; }
}
