import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

function decision(tool, input = {}, raw) {
  const r = spawnSync(process.execPath, ['hooks/mainnet-guard.js'], {
    input: raw ?? JSON.stringify({ tool_name: `mcp__plugin_chaingpt__${tool}`, tool_input: input }),
    encoding: 'utf8', env: { PATH: process.env.PATH, CHAINGPT_GUARD: 'on' }, timeout: 5000,
  });
  assert.equal(r.status, 0);
  return JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision;
}
test('every shipped autonomous signer forces confirmation', () => {
  const dir = 'mcp-server/src/tools';
  const names = readdirSync(dir).flatMap(f => [...readFileSync(`${dir}/${f}`, 'utf8').matchAll(/name: '(chaingpt_[^']+sign_and_send)'/g)].map(m => m[1]));
  assert.equal(names.length, 1); // only the ERC-4337 session-key signer remains
  for (const name of names) assert.equal(decision(name), 'ask', name);
});
test('signed submissions and facilitator settlement force confirmation by default', () => {
  for (const tool of ['chaingpt_aa_submit_userop','chaingpt_hl_submit_signed_action','chaingpt_pm_submit_signed_order','chaingpt_dex_cow_submit_signed_order']) assert.equal(decision(tool), 'ask');
  assert.equal(decision('chaingpt_x402_facilitator', { action: 'settle' }), 'ask');
  assert.equal(decision('chaingpt_x402_facilitator', { action: 'supported' }), undefined);
});
test('every hand-off of a signed x402 payment forces confirmation', () => {
  assert.equal(decision('chaingpt_x402_facilitator', { action: 'verify', paymentPayload: { payload: { signature: '0x01' } }, paymentRequirements: {} }), 'ask');
  assert.equal(decision('chaingpt_x402_fetch', { url: 'https://api.example/r', paymentId: '0x01', signature: '0x02' }), 'ask');
  assert.equal(decision('chaingpt_x402_fetch', { url: 'https://api.example/r', signature: '0x02' }), 'ask');
  assert.equal(decision('chaingpt_x402_fetch', { url: 'https://api.example/r', xPaymentHeader: 'eyJ4NDAyIjoxfQ==' }), 'ask', 'an older server still takes this one');
  assert.equal(decision('chaingpt_x402_fetch', { url: 'https://api.example/r' }), undefined);
  assert.equal(decision('chaingpt_x402_fetch', { url: 'https://api.example/r', signature: '  ' }), undefined);
});
test('reads pass and malformed hook input fails closed', () => {
  assert.equal(decision('chaingpt_wallet_balances'), undefined);
  for (const raw of ['{','{}','null','[]',JSON.stringify({ tool_name: 'chaingpt_wallet_balances', tool_input: [] })]) assert.equal(decision('', {}, raw), 'deny');
});
test('any agent-wallet signer name asks, including retired or future ones', () => {
  for (const name of ['chaingpt_agent_wallet_newchain_sign_and_send', 'chaingpt_agent_wallet_tron_sign_and_send', 'chaingpt_agent_wallet_sign_and_send']) {
    assert.equal(decision(name), 'ask', name);
  }
});
