// Security review p1 (memory): the domain fetch must stop reading a body at the cap, not after it has been read whole.
// `arrayBuffer()` buffers everything the other side sends until the timeout, so a web site that answers without a
// Content-Length (chunked, or lying) and keeps sending can fill the function's memory in ten seconds. The reader below
// never ends; the fetch has to give up on its own, and tell the caller `tooLarge`.
import { describe, expect, it, vi } from 'vitest';

let reply: () => Promise<unknown>;

vi.mock('@forge/api', () => ({
  asApp: vi.fn(),
  asUser: vi.fn(),
  route: (s: TemplateStringsArray) => s.join(''),
  webTrigger: { getUrl: vi.fn() },
  fetch: () => reply(),
}));

const { forgeFetchIdentityFile } = await import('../../src/store/platform');

const limits = { timeoutMs: 5000, maxBytes: 100 };
const URL_ = 'https://acme-supply.com/.well-known/veil-identity.json';

/** A response whose body never ends. `pulled` counts the chunks the reader asked for; `cancelled` says it was let go. */
function endless(chunk: number): { res: Response; stats: { pulled: number; cancelled: boolean } } {
  const stats = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      stats.pulled++;
      if (stats.pulled > 10_000) throw new Error('the reader never stopped');
      controller.enqueue(new Uint8Array(chunk).fill(0x20));
    },
    cancel() {
      stats.cancelled = true;
    },
  });
  return { res: new Response(body, { status: 200 }), stats };
}

describe('forgeFetchIdentityFile: a body that does not end', () => {
  it('stops at the cap, says tooLarge, and lets the connection go', async () => {
    const { res, stats } = endless(40);
    reply = async () => res;
    expect(await forgeFetchIdentityFile(URL_, limits)).toEqual({ status: 200, text: '', tooLarge: true });
    expect(stats.pulled).toBeLessThan(10); // 100 bytes at 40 per chunk: it needs three, not ten thousand
    expect(stats.cancelled).toBe(true);
  });

  it('reads a body of exactly the cap in full', async () => {
    reply = async () => new Response('x'.repeat(100), { status: 200 });
    const r = await forgeFetchIdentityFile(URL_, limits);
    expect(r.tooLarge).toBeUndefined();
    expect(r.text).toBe('x'.repeat(100));
  });

  it('a body of the cap plus one byte is too large', async () => {
    reply = async () => new Response('x'.repeat(101), { status: 200 });
    expect(await forgeFetchIdentityFile(URL_, limits)).toMatchObject({ tooLarge: true, text: '' });
  });

  // A node-fetch style `fetch` hands back a Node stream, which has no getReader(). It must be read whole, not thrown on.
  it('a body object with no getReader is read whole, and the cap still applies', async () => {
    const nodeLike = (text: string) => ({
      status: 200,
      headers: new Headers(),
      body: { pipe: () => undefined },
      arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    });
    reply = async () => nodeLike('x'.repeat(100));
    expect(await forgeFetchIdentityFile(URL_, limits)).toEqual({ status: 200, text: 'x'.repeat(100) });
    reply = async () => nodeLike('x'.repeat(101));
    expect(await forgeFetchIdentityFile(URL_, limits)).toMatchObject({ tooLarge: true, text: '' });
  });
});
