import { describe, it, expect, afterEach, vi } from 'vitest';
import './_setup.js';

// Offline DNS: example hosts resolve to a public documentation address; *.internal.test to loopback.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (host: string) => [{ address: host.endsWith('.internal.test') ? '127.0.0.1' : '93.184.215.14', family: 4 }]),
}));

// The network call is stubbed; the real host checks still run first.
const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../lib/public-url.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/public-url.js')>();
  return {
    ...real,
    publicFetch: async (url: string, init: unknown, opts: { httpsOnly?: boolean }) => {
      await real.assertPublicUrl(url, opts);
      return fetchMock(url, init, opts);
    },
  };
});

import { handleX402Tool } from '../tools/x402.js';
import { decodeBase64Header } from '../lib/x402.js';
import { privateKeyToAccount } from 'viem/accounts';

const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAYER = '0x1111111111111111111111111111111111111111';
const PAYEE = '0x2222222222222222222222222222222222222222';

const CHALLENGE = {
  x402Version: 1,
  accepts: [{
    scheme: 'exact',
    network: 'base',
    maxAmountRequired: '10000',
    resource: 'https://api.example.com/v1/report',
    payTo: PAYEE,
    maxTimeoutSeconds: 60,
    asset: USDC_BASE,
    extra: { name: 'USD Coin', version: '2' },
  }],
  error: 'X-PAYMENT header is required',
};

function mockFetch(status: number, body: string) {
  return fetchMock.mockResolvedValue(
    new Response(body, { status, headers: { 'content-type': 'application/json' } })
  );
}

afterEach(() => { vi.restoreAllMocks(); fetchMock.mockReset(); });

describe('chaingpt_x402_fetch', () => {
  it('returns the body on 2xx', async () => {
    mockFetch(200, JSON.stringify({ data: 'free content' }));
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/free' });
    expect(r.content[0].text).toContain('HTTP 200');
    expect(r.content[0].text).toContain('free content');
  });

  it('rejects non-https URLs', async () => {
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'http://insecure.example.com' });
    expect(r.content[0].text).toMatch(/https/);
  });

  it('decodes a 402 challenge and asks for `from` when absent', async () => {
    mockFetch(402, JSON.stringify(CHALLENGE));
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report' });
    const t = r.content[0].text;
    expect(t).toContain('HTTP 402 Payment Required');
    expect(t).toContain('10000');
    expect(t).toContain(PAYEE);
    expect(t).toContain('Pass `from`');
  });

  it('asks for a budget before building a payment, and refuses a price above it', async () => {
    mockFetch(402, JSON.stringify(CHALLENGE));
    let t = (await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report', from: PAYER })).content[0].text;
    expect(t).toContain('Pass maxAtomicAmount');
    expect(t).not.toContain('TransferWithAuthorization');
    mockFetch(402, JSON.stringify(CHALLENGE));
    t = (await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report', from: PAYER, maxAtomicAmount: '9999' })).content[0].text;
    expect(t).toMatch(/exceeds maxAtomicAmount 9999/);
  });

  it('builds the unsigned EIP-3009 typed data when `from` is given', async () => {
    mockFetch(402, JSON.stringify(CHALLENGE));
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report', from: PAYER, maxAtomicAmount: '10000' });
    const t = r.content[0].text;
    expect(t).toContain('TransferWithAuthorization');
    expect(t).toContain(PAYER);
    expect(t).toMatch(/paymentId: 0x[0-9a-f]{64}/);
  });

  it('lists the payment options and builds the chosen one', async () => {
    const cheap = { ...CHALLENGE.accepts[0], maxAmountRequired: '5000', payTo: '0x' + '4'.repeat(40) };
    const ask = async (over: object) => {
      mockFetch(402, JSON.stringify({ ...CHALLENGE, accepts: [CHALLENGE.accepts[0], cheap] }));
      return (await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report', ...over })).content[0].text;
    };
    expect(await ask({})).toMatch(/Option: +0 of these[^]*\[1\] \["exact","base","5000",/);
    expect(await ask({ from: PAYER, maxAtomicAmount: '5000' })).toMatch(/exceeds maxAtomicAmount 5000/);
    const t = await ask({ from: PAYER, maxAtomicAmount: '5000', option: 1 });
    expect(t).toMatch(/paymentId: 0x[0-9a-f]{64}/);
    expect(t).toContain(`"to": "${cheap.payTo}"`);
    for (const option of [2, -1, 0.5, '1']) expect(await ask({ from: PAYER, maxAtomicAmount: '10000', option })).toMatch(/option must be a number from 0 to 1/);
  });

  it('an old-style header is refused, not sent', async () => {
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report', xPaymentHeader: 'BASE64HEADER' });
    expect(r.content[0].text).toMatch(/no longer accepted/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('handles a malformed 402 body gracefully', async () => {
    mockFetch(402, 'not json');
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/v1/report' });
    expect(r.content[0].text).toMatch(/not valid x402 JSON/);
  });
});

describe('x402_fetch SSRF guards', () => {
  it('refuses hosts that resolve to loopback/private addresses and literal internal IPs', async () => {
    for (const url of ['https://metadata.internal.test/latest', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x']) {
      const r = await handleX402Tool('chaingpt_x402_fetch', { url });
      expect(r.content[0].text, url).toMatch(/loopback, private or link-local/);
    }
  });

  it('does not follow redirects', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } }));
    const r = await handleX402Tool('chaingpt_x402_fetch', { url: 'https://api.example.com/pay' });
    expect(r.content[0].text).toMatch(/redirect .* not followed/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][2]).toEqual({ httpsOnly: true });
  });
});

describe('x402_build_payment server-controlled fields', () => {
  it('caps the validity window at one hour and shows unknown tokens in atomic units', async () => {
    const req = { ...CHALLENGE.accepts[0], asset: '0x' + '3'.repeat(40), maxTimeoutSeconds: 10 ** 9, extra: { name: 'Weird', version: '1' } };
    const t = (await handleX402Tool('chaingpt_x402_build_payment', { from: PAYER, requirements: req, maxAtomicAmount: '10000' })).content[0].text;
    const expires = Date.parse(/expires:\s+(\S+)/.exec(t)![1]);
    expect(expires - Date.now()).toBeLessThanOrEqual(3600_000 + 5_000);
    expect(t).toContain('unrecognised token: amounts shown in atomic units');
    expect(t).toMatch(/pay:\s+10000 /);
    // The label is display-only: the EIP-712 domain name is exactly what the server's requirements said.
    expect(t).toMatch(/"name": "Weird"/);
  });
});

describe('a signed payment goes to the URL that asked for it, once', () => {
  const account = privateKeyToAccount(`0x${'11'.repeat(32)}`);
  const URL_ = 'https://api.example.com/v1/report';
  const call = async (args: Record<string, unknown>) => (await handleX402Tool('chaingpt_x402_fetch', args)).content[0].text;
  // A 402 answer, signed the way a wallet does it: from the text the tool shows.
  async function challenged(args: Record<string, unknown> = {}) {
    mockFetch(402, JSON.stringify(CHALLENGE));
    const t = await call({ url: URL_, from: account.address, maxAtomicAmount: '10000', ...args });
    const typed = JSON.parse(/\(eth_signTypedData_v4\) ---\n([\s\S]*?\n})\n/.exec(t)![1]);
    const signature = await account.signTypedData(typed);
    fetchMock.mockReset();
    return { paymentId: /paymentId: (0x[0-9a-f]{64})/.exec(t)![1], signature, typed };
  }

  it('repeats the same request with the payment, and never shows the header', async () => {
    const { paymentId, signature } = await challenged({ method: 'POST', body: '{"q":1}' });
    mockFetch(200, JSON.stringify({ data: 'paid content' }));
    const t = await call({ url: URL_, paymentId, signature, method: 'GET', body: '{"q":2}' });
    expect(t).toContain('paid via X-PAYMENT');
    expect(t).toContain('paid content');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"q":1}');
    const header = (init.headers as Record<string, string>)['X-PAYMENT'];
    const sent = decodeBase64Header<any>(header);
    expect(sent.payload.authorization).toMatchObject({ from: account.address, to: PAYEE, value: '10000', nonce: paymentId });
    expect(sent.payload.signature).toBe(signature);
    expect(t).not.toContain(header);
  });

  it('is refused for any other URL, and still works for its own', async () => {
    const { paymentId, signature } = await challenged();
    for (const url of ['https://other.example.com/v1/report', 'https://api.example.com/v1/other', `${URL_}?x=1`]) {
      expect(await call({ url, paymentId, signature }), url).toMatch(/belongs to https:\/\/api\.example\.com\/v1\/report/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    mockFetch(200, '{}');
    expect(await call({ url: URL_, paymentId, signature })).toContain('paid via X-PAYMENT');
  });

  it('is sent once, also when two calls come at the same time or the answer is lost', async () => {
    const { paymentId, signature } = await challenged();
    fetchMock.mockRejectedValue(new Error('timeout'));
    const both = await Promise.all([call({ url: URL_, paymentId, signature }), call({ url: URL_, paymentId, signature })]);
    expect(both.filter((t) => /request with the signed payment did not complete \(timeout\).*may still be settled/.test(t))).toHaveLength(1);
    expect(both.filter((t) => /already tried once/.test(t))).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says that the payment may still be settled when the answer is a redirect or unreadable', async () => {
    const redirected = await challenged();
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://x.example' } }));
    expect(await call({ url: URL_, paymentId: redirected.paymentId, signature: redirected.signature })).toMatch(/not followed.*may still be settled until \d{4}-/);
    const unread = await challenged();
    fetchMock.mockResolvedValue(new Response(new ReadableStream({ start: (c) => c.error(new Error('cut off')) }), { status: 200 }));
    expect(await call({ url: URL_, paymentId: unread.paymentId, signature: unread.signature })).toMatch(/could not be read.*may still be settled/);
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://x.example' } }));
    expect(await call({ url: URL_ })).not.toMatch(/settled/);
  });

  it('a wrong signature, an unknown id and a missing one send nothing', async () => {
    const { paymentId, typed } = await challenged();
    const other = await privateKeyToAccount(`0x${'22'.repeat(32)}`).signTypedData(typed);
    expect(await call({ url: URL_, paymentId, signature: other })).toMatch(/Signature does not match/);
    expect(await call({ url: URL_, paymentId: `0x${'33'.repeat(32)}`, signature: other })).toMatch(/No open payment/);
    expect(await call({ url: URL_, signature: other })).toMatch(/No open payment/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('expires with its authorization', async () => {
    const { paymentId, signature } = await challenged();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    expect(await call({ url: URL_, paymentId, signature })).toMatch(/No open payment.*check whether it was settled before you pay again/);
  });

  it('terms for another resource build no payment; http behind a proxy is the same resource', async () => {
    const terms = (resource: string) => mockFetch(402, JSON.stringify({ ...CHALLENGE, accepts: [{ ...CHALLENGE.accepts[0], resource }] }));
    const args = { url: URL_, from: account.address, maxAtomicAmount: '10000' };
    for (const resource of ['https://shop.example.net/v1/report', 'https://api.example.com/v1/other']) {
      terms(resource);
      expect(await call(args), resource).toMatch(/for another resource/);
    }
    for (const resource of ['http://api.example.com/v1/report', '/v1/report', '']) {
      terms(resource);
      expect(await call(args), resource).toMatch(/paymentId: 0x/);
    }
  });

  it('is not handed to a facilitator, before or after use', async () => {
    const { paymentId } = await challenged();
    for (const action of ['verify', 'settle']) {
      const t = (await handleX402Tool('chaingpt_x402_facilitator', { action, facilitatorUrl: 'https://facilitator.example.com',
        paymentPayload: { payload: { signature: '0x01', authorization: { nonce: paymentId.toUpperCase().replace('0X', '0x') } } }, paymentRequirements: {} })).content[0].text;
      expect(t, action).toMatch(/only sent there/);
    }
  });
});
