import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as http from '../lib/http.js';

const root = mkdtempSync(join(tmpdir(), 'signer-regression-'));
const activity = join(root, 'activity.jsonl');
const policyFile = join(root, 'policy.json');
beforeEach(() => {
  vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); mkdirSync(root);
  process.env.CHAINGPT_ACTIVITY_FILE = activity; process.env.CHAINGPT_AGENT_POLICY_FILE = policyFile;
  process.env.CHAINGPT_DISABLE_KEYCHAIN = '1';
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('ERC-4337 finality binds the reserved operation', () => {
  it.each(['matching', 'other-operation', 'other-entrypoint', 'missing-event', 'removed-event', 'wrong-bundler-hash', 'wrong-transaction', 'not-finalized', 'reorg'])(
    'retains the hold unless canonical inclusion is proven (%s)', async kind => {
      const { finalizedUserOperationReceipt } = await import('../lib/signing-finality.js');
      const { toEventSelector } = await import('viem');
      const operation = '0x' + 'ab'.repeat(32);
      const entryPoint = '0x' + '11'.repeat(20);
      const log = {
        address: kind === 'other-entrypoint' ? '0x' + '22'.repeat(20) : entryPoint,
        topics: [toEventSelector('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)'), kind === 'other-operation' ? '0x' + 'cd'.repeat(32) : operation],
        removed: kind === 'removed-event',
      };
      const rpc = vi.spyOn(http, 'jsonRpcFallback').mockImplementation(async (_urls, method, params) => {
        if (method === 'eth_getTransactionReceipt') return {
          transactionHash: kind === 'wrong-transaction' ? '0xother' : '0xtx', blockNumber: '0x2', blockHash: '0xaaa',
          logs: kind === 'missing-event' ? [] : [log],
        } as any;
        return (params?.[0] === 'finalized' ? { number: kind === 'not-finalized' ? '0x1' : '0x3' } : { hash: kind === 'reorg' ? '0xbbb' : '0xaaa' }) as any;
      });
      const receipt = { userOpHash: kind === 'wrong-bundler-hash' ? '0xwrong' : operation, receipt: { transactionHash: '0xtx' } };
      expect(await finalizedUserOperationReceipt(['https://fixture.invalid', 'https://second.invalid'], operation, entryPoint, receipt)).toBe(kind === 'matching');
      if (kind === 'wrong-bundler-hash') expect(rpc).not.toHaveBeenCalled();
    },
  );

  // What each address says: the block it calls final, null for no answer, undefined for a transaction it doesn't know yet. One host never releases the hold.
  it.each<[string, Record<string, string | null | undefined>, boolean]>([
    ['one host only', { 'a.invalid': '0xaaa' }, false],
    ['one host under two addresses', { 'a.invalid': '0xaaa', 'a.invalid/second': '0xaaa' }, false],
    ['the second host has no proof', { 'a.invalid': '0xaaa', 'b.invalid': null }, false],
    ['two hosts agree, one of them has a dead second address', { 'a.invalid/up': '0xaaa', 'b.invalid': '0xaaa', 'a.invalid/down': null }, true],
    ['two hosts agree, the first address of one is behind', { 'b.invalid': '0xaaa', 'a.invalid/behind': undefined, 'a.invalid/up': '0xaaa' }, true],
    ['two hosts agree, another address of one names another block', { 'a.invalid': '0xaaa', 'b.invalid': '0xaaa', 'a.invalid/other': '0xbbb' }, false],
    ['two hosts agree', { 'a.invalid': '0xaaa', 'b.invalid': '0xaaa' }, true],
    ['two agree, a third is behind', { 'a.invalid': null, 'b.invalid': '0xaaa', 'c.invalid': '0xaaa' }, true],
    ['a third host names another block', { 'a.invalid': '0xaaa', 'b.invalid': '0xaaa', 'c.invalid': '0xbbb' }, false],
  ])('needs two hosts that agree: %s', async (_label, says, released) => {
    const { finalizedUserOperationReceipt, finalizedEvmReceipt } = await import('../lib/signing-finality.js');
    const { toEventSelector } = await import('viem');
    const operation = '0x' + 'ab'.repeat(32), entryPoint = '0x' + '11'.repeat(20);
    const topics = [toEventSelector('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)'), operation];
    vi.spyOn(http, 'jsonRpcFallback').mockImplementation(async (urls, method, params) => {
      expect(urls).toHaveLength(1); // each address answers for itself, never one in another's place
      const block = says[urls[0].slice('https://'.length)];
      if (block === null) throw new Error('no answer');
      if (block === undefined) return null as any;
      if (method === 'eth_getTransactionReceipt') return { transactionHash: '0xtx', blockNumber: '0x2', blockHash: block, logs: [{ address: entryPoint, topics }] } as any;
      return (params?.[0] === 'finalized' ? { number: '0x3' } : { hash: block }) as any;
    });
    const rpcs = Object.keys(says).map((h) => `https://${h}`);
    expect(await finalizedUserOperationReceipt(rpcs, operation, entryPoint, { userOpHash: operation, receipt: { transactionHash: '0xtx' } })).toBe(released);
    expect(await finalizedEvmReceipt(rpcs, '0xtx')).toBe(released);
  });
});
