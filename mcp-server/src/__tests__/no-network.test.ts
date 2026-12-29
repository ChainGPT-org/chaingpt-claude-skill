import { get } from 'node:http';
import { connect, Socket } from 'node:net';
import { describe, expect, it } from 'vitest';

describe('Tests stay on this computer', () => {
  it('refuses and records every other host, with fetch and without', async () => {
    await expect(fetch('https://prices.example/')).rejects.toThrow();
    await expect(new Promise((_, failed) => get('http://node.example/').on('error', failed))).rejects.toThrow(/must not reach node\.example/);
    const lookup = (_name: string, _how: unknown, done: any) => done(null, [{ address: '192.0.2.1', family: 4 }]);
    await expect(new Promise((_, failed) => get('http://own-lookup.example/', { lookup }).on('error', failed))).rejects.toThrow(/must not reach own-lookup\.example/);
    await expect(new Promise((_, failed) => connect(80, '192.0.2.1').on('error', failed))).rejects.toThrow(/must not reach 192\.0\.2\.1/);
    await expect(new Promise((_, failed) => new Socket().connect(80, '192.0.2.2').on('error', failed))).rejects.toThrow(/must not reach 192\.0\.2\.2/);
    const own = Object.freeze({ port: 80, lookup }); // no host means localhost
    await expect(new Promise((_, failed) => connect(own as any).on('error', failed))).rejects.toThrow(/must not reach localhost/);
    const { refused } = await import('./_no-network.js'); // only here: until now it must come from vitest.config.mjs
    expect(refused.splice(0)).toEqual(['prices.example:443', 'node.example:80', 'own-lookup.example:80', '192.0.2.1:80', '192.0.2.2:80', 'localhost:80']);
  });

  it.fails('fails a test that swallows the refusal', async () => {
    await fetch('https://prices.example/').catch(() => {});
  });
});
