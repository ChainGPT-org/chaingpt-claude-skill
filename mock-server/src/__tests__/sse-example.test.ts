import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import request from 'supertest';
import { expect, it } from 'vitest';

// Starts examples/sse/server.js as it is. Only the chat package and dotenv are stand-ins; the chat counts its questions.
it('the SSE example answers its own page only, on this computer only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sse-example-'));
  const add = (name: string, file: string, text: string) => {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(join(dir, 'node_modules', name, file), text);
  };
  copyFileSync(resolve(__dirname, '../../../examples/sse/server.js'), join(dir, 'server.mjs'));
  add('dotenv', 'config.js', '');
  add('dotenv', 'package.json', '{"exports":{"./config":"./config.js"}}');
  add('@chaingpt/generalchat', 'index.mjs', "import { Readable } from 'node:stream'; let n = 0; export class GeneralChat { async createChatStream() { return Readable.from([`question ${++n}`]); } }");
  add('@chaingpt/generalchat', 'package.json', '{"exports":"./index.mjs"}');
  symlinkSync(dirname(require.resolve('express/package.json')), join(dir, 'node_modules/express'));
  const port = await new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address() as { port: number }; s.close(() => done(p)); });
  });
  const child = spawn(process.execPath, ['server.mjs'], { cwd: dir, env: { PORT: String(port), CHAINGPT_API_KEY: 'fixture-only' } });
  try {
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    await new Promise<void>((ready, failed) => { child.stdout.once('data', () => ready()); child.once('exit', () => failed(new Error(err))); });
    const ask = (site: string, host = `localhost:${port}`) => request(`http://127.0.0.1:${port}`).get('/sse/chat?q=hello').set('Sec-Fetch-Site', site).set('Host', host);
    expect((await ask('cross-site')).status, 'another website').toBe(403);
    expect((await ask('same-site')).status, 'another local port').toBe(403);
    for (const host of [`other.example:${port}`, `localhost.other.example:${port}`]) expect((await ask('same-origin', host)).status, host).toBe(403);
    const own = await ask('same-origin');
    expect(own.status).toBe(200);
    expect(own.text).toContain('question 1'); // the refused ones never reached the paid API
    await expect(request(`http://127.0.0.2:${port}`).get('/sse/chat')).rejects.toThrow(); // Linux: another address of this computer
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
