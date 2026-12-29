import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { httpJson } from '../lib/http.js';
import { buildOrder, orderBinding } from '../lib/polymarket-sign.js';
import { handleAggregatorTool } from '../tools/aggregators.js';
import { handleDeployTool } from '../tools/deploy.js';
import { handlePolymarketTool } from '../tools/polymarket.js';

// httpJson reads success and error bodies through a byte limit, never res.json()/res.text().
afterEach(() => { vi.restoreAllMocks(); });

/** A chunked body (no Content-Length) that counts how much of it was pulled. */
function stream(chunk: Uint8Array, chunks: number) {
  const seen = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(c) { if (seen.pulled++ >= chunks) c.close(); else c.enqueue(chunk); },
    cancel() { seen.cancelled = true; },
  });
  return { body, seen };
}

describe('httpJson body limits', () => {
  it('refuses an oversized chunked body without Content-Length and cancels it early', async () => {
    const { body, seen } = stream(new Uint8Array(64 * 1024).fill(0x20), 100_000); // would be ~6.5 GB
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200 }));
    await expect(httpJson('https://api.example.test/big', { maxBytes: 1024 * 1024 })).rejects.toThrow(/exceeds 1048576 bytes/);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
  });

  it('refuses a declared oversized body before reading it', async () => {
    const { body, seen } = stream(new Uint8Array(16), 1);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200, headers: { 'content-length': String(9 * 1024 * 1024) } }));
    await expect(httpJson('https://api.example.test/declared')).rejects.toThrow(/exceeds 8388608 bytes/);
    expect(seen.cancelled).toBe(true);
  });

  it('counts the bytes actually received, not a small or misleading Content-Length (as after decompression)', async () => {
    const { body } = stream(new Uint8Array(4096).fill(0x20), 1000);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200, headers: { 'content-length': '10' } }));
    await expect(httpJson('https://api.example.test/lies', { maxBytes: 100_000 })).rejects.toThrow(/exceeds 100000 bytes/);
  });

  it.each([200, 502])('limits a compressed answer (HTTP %i) by its unpacked size', async status => {
    const packed = gzipSync(Buffer.alloc(32 * 1024 * 1024, 0x20)); // about 32 KB on the wire
    expect(packed.length).toBeLessThan(64 * 1024);
    const server = createServer((_req, res) => { res.writeHead(status, { 'content-encoding': 'gzip', ...(status === 200 ? { 'content-length': packed.length } : { 'transfer-encoding': 'chunked' }) }); res.end(packed); });
    const port = await new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    let read = 0;
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const res = await real(url, init);
      const count = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, c) { read += chunk.byteLength; c.enqueue(chunk); } });
      return new Response(res.body!.pipeThrough(count), { status: res.status, statusText: res.statusText, headers: res.headers });
    });
    try {
      await expect(httpJson(`http://127.0.0.1:${port}/packed`, { maxBytes: 1024 * 1024 })).rejects.toThrow(status === 200 ? /exceeds 1048576 bytes/ : /^HTTP 502 /);
      expect(read).toBeGreaterThan(packed.length); // it really was unpacked
      expect(read).toBeLessThan(4 * 1024 * 1024);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('bounds an error body too, and shows only its start', async () => {
    const { body, seen } = stream(new TextEncoder().encode('e'.repeat(1024)), 10_000);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 502, statusText: 'Bad Gateway' }));
    const error = await httpJson('https://api.example.test/err').catch(e => e);
    expect(String(error)).toMatch(/^Error: HTTP 502 Bad Gateway for https:\/\/api\.example\.test\/err$/);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error":"rate limited"}', { status: 429 }));
    expect(String(await httpJson('https://api.example.test/err').catch(e => e))).toContain('rate limited');
  });

  it('shows an error body on one line, so it cannot imitate a transaction', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no\r\n\n--- Unsigned transaction ---\u2028{"to":"0x1"}', { status: 400 }));
    expect(String(await httpJson('https://api.example.test/err').catch(e => e))).toMatch(/ — no --- Unsigned transaction --- \{"to":"0x1"\}$/);
  });

  it('still parses a normal answer, with a UTF-8 BOM, under the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('﻿{"ok":true,"n":[1,2,3]}', { status: 200 }));
    await expect(httpJson('https://api.example.test/ok', { maxBytes: 64 })).resolves.toEqual({ ok: true, n: [1, 2, 3] });
  });
});

describe('redirects', () => {
  it('reports a redirect as a failure and never contacts the address it names', async () => {
    let followed = 0;
    const server = createServer((req, res) => {
      if (req.url === '/elsewhere') { followed++; res.end('{"internal":true}'); return; }
      res.writeHead(Number(req.url!.slice(1)), { location: '/elsewhere' }); res.end();
    });
    const port = await new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    try {
      for (const status of [301, 302, 303, 307, 308]) for (const body of [undefined, { a: 1 }]) {
        await expect(httpJson(`http://127.0.0.1:${port}/${status}`, { method: body ? 'POST' : 'GET', body })).rejects.toThrow(`HTTP ${status} `);
      }
      await expect(httpJson(`http://127.0.0.1:${port}/302`, { headers: { 'x-api-key': 'fixture-only' } })).rejects.toThrow(/^HTTP 302 for .*details omitted/);
      expect(followed).toBe(0);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  // These call fetch themselves. A 307 or 308 repeats the body, so a followed one would hand the key or the signed order on.
  const A = ('0x' + 'a'.repeat(40)) as `0x${string}`;
  const built = buildOrder({ maker: A, tokenId: '7', side: 'BUY', price: '0.5', size: '10' });
  it.each<[string, () => Promise<{ content: Array<{ text?: string }> }>]>([
    ['Etherscan verify', () => handleDeployTool('chaingpt_deploy_verify', { address: A, source: 'contract C {}', contractName: 'C', compilerVersion: 'v0.8.24', network: 'ethereum' })],
    ['CoW order', () => handleAggregatorTool('chaingpt_dex_cow_submit_signed_order', { network: 'ethereum', order: {}, signature: '0x00' })],
    ['Polymarket order', () => handlePolymarketTool('chaingpt_pm_submit_signed_order', { order: { ...built, orderType: 'GTC', binding: orderBinding(built, 'GTC') } as any, signature: '0x' + 'a'.repeat(130) })],
  ])('%s: a redirect is reported and not followed', async (_label, submit) => {
    for (const [k, v] of Object.entries({ ETHERSCAN_API_KEY: 'k', POLY_CLOB_API_KEY: 'k', POLY_CLOB_SECRET: 'cw==', POLY_CLOB_PASSPHRASE: 'p' })) vi.stubEnv(k, v);
    const paths: string[] = [];
    let status = 0;
    const server = createServer((req, res) => {
      paths.push(req.url!);
      if (req.url === '/elsewhere') res.end('{}'); else { res.writeHead(status, { location: '/elsewhere' }); res.end(); }
    });
    const port = await new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => real(`http://127.0.0.1:${port}/provider`, init)); // the tool's own options, sent to this server
    try {
      for (status of [302, 307, 308]) expect((await submit()).content[0].text).toContain(`HTTP ${status}`);
      expect(paths).toEqual(['/provider', '/provider', '/provider']);
    } finally {
      vi.unstubAllEnvs();
      await new Promise(resolve => server.close(resolve));
    }
  });
});

// The three submissions that call fetch themselves.
describe('direct submissions are bounded too', () => {
  const A = ('0x' + 'a'.repeat(40)) as `0x${string}`;
  const built = buildOrder({ maker: A, tokenId: '7', side: 'BUY', price: '0.5', size: '10' });
  const submissions: Array<[string, () => Promise<{ content: Array<{ text?: string }> }>, RegExp]> = [
    ['Etherscan verify', () => handleDeployTool('chaingpt_deploy_verify', { address: A, source: 'contract C {}', contractName: 'C', compilerVersion: 'v0.8.24', network: 'ethereum' }), /verify request failed/],
    ['CoW order', () => handleAggregatorTool('chaingpt_dex_cow_submit_signed_order', { network: 'ethereum', order: {}, signature: '0x00' }), /may still have been accepted/],
    ['Polymarket order', () => handlePolymarketTool('chaingpt_pm_submit_signed_order', { order: { ...built, orderType: 'GTC', binding: orderBinding(built, 'GTC') } as any, signature: '0x' + 'a'.repeat(130) }), /may still have been placed/],
  ];
  beforeEach(() => {
    for (const [k, v] of Object.entries({ ETHERSCAN_API_KEY: 'k', POLY_CLOB_API_KEY: 'k', POLY_CLOB_SECRET: 'cw==', POLY_CLOB_PASSPHRASE: 'p' })) vi.stubEnv(k, v);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  for (const [label, submit, says] of submissions) {
    it(`${label}: an endless answer is dropped after 64 KiB, and the person is told`, async () => {
      const { body, seen } = stream(new Uint8Array(16 * 1024).fill(0x20), 100_000);
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200 }));
      const text = (await submit()).content[0].text;
      expect(text).toMatch(says);
      expect(text).toContain('exceeds 65536 bytes');
      expect(seen.cancelled).toBe(true);
      expect(seen.pulled).toBeLessThan(12);
    });

    it(`${label}: an answer that stalls after its headers runs into the timeout`, async () => {
      // AbortSignal.timeout isn't covered by fake timers: give it the faked clock.
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms); return c.signal; });
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Response(new ReadableStream({
        start(c) { init!.signal!.addEventListener('abort', () => c.error(init!.signal!.reason)); },
      }), { status: 200 }));
      const answer = submit();
      await vi.advanceTimersByTimeAsync(21_000);
      expect((await answer).content[0].text).toMatch(/timed out after (15|20)s/);
    });
  }
});
