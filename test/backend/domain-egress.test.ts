// The one new way out (roadmap §2.2 #8): a GET of the well-known file on a domain an administrator names. These tests pin
// what that request is (and is not), and that the code switch and the manifest move together, so a half-approved state
// (code that fetches, manifest that refuses; or a manifest that allows every host, code that never asks) cannot be
// committed by accident. @forge/api is replaced by a recorder: nothing here touches a network.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const { DOMAIN_LOOKUP_EGRESS, forgeFetchIdentityFile, forgePlatform } = await import('../../src/store/platform');

const limits = { timeoutMs: 5000, maxBytes: 100 };
const FILE_URL = 'https://acme-supply.com/.well-known/veil-identity.json';
const answer = (over: { status?: number; length?: string | null; bytes?: Uint8Array } = {}) => {
  const bytes = over.bytes ?? new TextEncoder().encode('{"v":1}');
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

describe('forgeFetchIdentityFile: the request', () => {
  it('is one GET with no body, no credentials and no word about this site, and a redirect is an error', async () => {
    const a = answer();
    reply = async () => a.res;
    const res = await forgeFetchIdentityFile(FILE_URL, limits);
    expect(res).toEqual({ status: 200, text: '{"v":1}' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(FILE_URL);
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.body).toBeUndefined();
    expect(calls[0]?.init.redirect).toBe('error');
    expect(Object.keys(calls[0]?.init.headers ?? {})).toEqual(['Accept']);
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('does not read a body that announces more than the cap', async () => {
    const a = answer({ length: '101' });
    reply = async () => a.res;
    expect(await forgeFetchIdentityFile(FILE_URL, limits)).toEqual({ status: 200, text: '', tooLarge: true });
    expect(a.arrayBuffer).not.toHaveBeenCalled();
  });

  it('refuses a body longer than the cap when no length was announced, and accepts one of exactly the cap', async () => {
    reply = async () => answer({ bytes: new Uint8Array(101) }).res;
    expect(await forgeFetchIdentityFile(FILE_URL, limits)).toMatchObject({ tooLarge: true, text: '' });
    reply = async () => answer({ bytes: new Uint8Array(100).fill(0x20) }).res;
    expect((await forgeFetchIdentityFile(FILE_URL, limits)).tooLarge).toBeUndefined();
  });

  it('passes a status through, and lets a failed connection or a redirect reject', async () => {
    reply = async () => answer({ status: 404 }).res;
    expect((await forgeFetchIdentityFile(FILE_URL, limits)).status).toBe(404);
    reply = async () => {
      throw new Error('uri requested responds with a redirect, redirect mode is set to error');
    };
    await expect(forgeFetchIdentityFile(FILE_URL, limits)).rejects.toThrow(/redirect/);
  });
});

describe('the switch and the manifest agree', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  /** The proposal in docs/plans/agent-notes/p1-domain-identity.md §5: a bare `*` under permissions.external.fetch.backend. */
  const allowsAnyHost = /^\s*-\s*address:\s*'\*'\s*(#.*)?$/m.test(manifest);

  it('the adapter is attached exactly when the manifest allows the request', () => {
    expect(forgePlatform().fetchIdentityFile !== undefined).toBe(DOMAIN_LOOKUP_EGRESS);
    expect(DOMAIN_LOOKUP_EGRESS).toBe(allowsAnyHost);
  });

  it('every other egress line is still a named host: the lookup is the only open one', () => {
    const addresses = [...manifest.matchAll(/^\s*-\s*address:\s*(\S+)/gm)].map((m) => (m[1] ?? '').replace(/['"]/g, ''));
    expect(addresses.filter((a) => a === '*' || a.startsWith('http'))).toEqual(allowsAnyHost ? ['*'] : []);
    expect(addresses).toEqual(expect.arrayContaining(['*.webtrigger.atlassian.app', 'api.anthropic.com']));
  });
});
