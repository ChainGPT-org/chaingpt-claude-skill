import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpJson } from '../lib/http.js';

// C10 row 721: httpJson reads success and error bodies through a byte limit, never res.json()/res.text().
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

  it('still parses a normal answer, with a UTF-8 BOM, under the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('﻿{"ok":true,"n":[1,2,3]}', { status: 200 }));
    await expect(httpJson('https://api.example.test/ok', { maxBytes: 64 })).resolves.toEqual({ ok: true, n: [1, 2, 3] });
  });
});
