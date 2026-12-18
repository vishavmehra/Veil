// The one way out of the anchoring (roadmap §2.2 #10): a POST of a 59-byte time-stamp request. These tests pin what that
// request is (and is not), and that the code switch, the manifest and the configured address move together, so a half-
// approved state cannot be committed by accident. @forge/api is replaced by a recorder: nothing here touches a network.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANCHOR_SERVICE, ANCHOR_URL } from '../../packages/core/src/config';

interface Call {
  url: string;
  init: { method?: string; body?: unknown; headers?: Record<string, string>; redirect?: string; signal?: AbortSignal };
}
const calls: Call[] = [];
let reply: () => Promise<unknown>;

vi.mock('@forge/api', () => ({
  asApp: vi.fn(),
  asUser: vi.fn(),
  route: (s: TemplateStringsArray) => s.join(''),
  webTrigger: { getUrl: vi.fn() },
  fetch: (url: string, init: Call['init']) => {
    calls.push({ url, init });
    return reply();
  },
}));

const { ANCHOR_EGRESS, forgeFetchTimestamp, forgePlatform } = await import('../../src/store/platform');

const limits = { timeoutMs: 5000, maxBytes: 100 };
const REQUEST = Uint8Array.from({ length: 59 }, (_, i) => i);
const answer = (over: { status?: number; length?: string | null; bytes?: Uint8Array } = {}) => {
  const bytes = over.bytes ?? Uint8Array.from([1, 2, 3, 4]);
  const arrayBuffer = vi.fn(async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return {
    res: {
      status: over.status ?? 200,
      headers: { get: (n: string) => (n === 'content-length' ? (over.length ?? null) : null) },
      arrayBuffer,
    },
    arrayBuffer,
  };
};

beforeEach(() => {
  calls.length = 0;
});

describe('forgeFetchTimestamp: the request', () => {
  it('is one POST of exactly the request bytes with the two protocol content types, and a redirect is an error', async () => {
    const a = answer();
    reply = async () => a.res;
    const res = await forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits);
    expect(res).toEqual({ status: 200, body: Uint8Array.from([1, 2, 3, 4]) });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(ANCHOR_URL);
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.redirect).toBe('error');
    expect(calls[0]?.init.headers).toEqual({ 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' });
    const body = calls[0]?.init.body;
    expect(body).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(body as ArrayBuffer)).toEqual(REQUEST);
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends only the bytes of a view, not the buffer behind it', async () => {
    reply = async () => answer().res;
    const wide = new Uint8Array(200).fill(7);
    wide.set(REQUEST, 30);
    await forgeFetchTimestamp(ANCHOR_URL, wide.subarray(30, 30 + REQUEST.length), limits);
    expect(new Uint8Array(calls[0]?.init.body as ArrayBuffer)).toEqual(REQUEST);
  });

  it('does not read a body that announces more than the cap', async () => {
    const a = answer({ length: '101' });
    reply = async () => a.res;
    const res = await forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits);
    expect(res).toMatchObject({ status: 200, tooLarge: true });
    expect(res.body.byteLength).toBe(0);
    expect(a.arrayBuffer).not.toHaveBeenCalled();
  });

  it('refuses a body longer than the cap when no length was announced, and accepts one of exactly the cap', async () => {
    reply = async () => answer({ bytes: new Uint8Array(101) }).res;
    expect(await forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits)).toMatchObject({ tooLarge: true });
    reply = async () => answer({ bytes: new Uint8Array(100).fill(9) }).res;
    const ok = await forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits);
    expect(ok.tooLarge).toBeUndefined();
    expect(ok.body.byteLength).toBe(100);
  });

  it('passes a status through, and lets a failed connection or a redirect reject', async () => {
    reply = async () => answer({ status: 429 }).res;
    expect((await forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits)).status).toBe(429);
    reply = async () => {
      throw new Error('uri requested responds with a redirect, redirect mode is set to error');
    };
    await expect(forgeFetchTimestamp(ANCHOR_URL, REQUEST, limits)).rejects.toThrow(/redirect/);
  });
});

describe('the switch, the address and the manifest agree', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  const addresses = [...manifest.matchAll(/^\s*-\s*address:\s*(\S+)/gm)].map((m) => (m[1] ?? '').replace(/['"]/g, ''));

  it('the adapter is attached exactly when the manifest names the service', () => {
    expect(forgePlatform().fetchTimestamp !== undefined).toBe(ANCHOR_EGRESS);
    expect(ANCHOR_EGRESS).toBe(addresses.includes(ANCHOR_SERVICE));
  });

  it('the configured address is https, on the named host, with no query and no credentials', () => {
    const url = new URL(ANCHOR_URL);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe(ANCHOR_SERVICE);
    expect(url.search + url.hash + url.username + url.password).toBe('');
    expect(addresses).toContain(ANCHOR_SERVICE);
  });
});
