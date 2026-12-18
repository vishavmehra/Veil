import { describe, expect, it } from 'vitest';
import { MAX_ENVELOPE_BYTES } from '@veil/core';
import { siteIdentity } from '../../src/state/identity';
import { loadAccount } from '../../src/state/ledger';
import { getPartner, putPartner } from '../../src/state/partners';
import { enqueue } from '../../src/transport/outbox';
import { handleInbound } from '../../src/webtrigger/inbound';
import { ask, makeSite, pair, SCOPE, SECRET_PROBE, type Site } from './harness';

/** The last probe envelope B posted to A, as raw wire text. */
function lastProbeEnvelope(b: Site): string {
  const posts = b.platform.http.sent.filter((r) => r.method === 'POST' && r.body !== undefined);
  for (const r of posts.reverse()) {
    if ((JSON.parse(r.body as string) as { type: string }).type === 'probe') return r.body as string;
  }
  throw new Error('no probe envelope was sent');
}

async function ready(): Promise<{ a: Site; b: Site; orgA: string; orgB: string; raw: string }> {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA, orgB } = await pair(a, b);
  await ask(b, orgA, SECRET_PROBE);
  return { a, b, orgA, orgB, raw: lastProbeEnvelope(b) };
}

const post = (s: Site, body: string) => handleInbound(s.deps, { method: 'POST', body });

describe('inbound web trigger rejects before any handler runs (P-11, D-39)', () => {
  it('an oversize body is refused with 413 and nothing is written', async () => {
    const { a } = await ready();
    const mark = a.store.writes.length;
    const res = await post(a, 'x'.repeat(MAX_ENVELOPE_BYTES + 1));
    expect(res.statusCode).toBe(413);
    expect(a.store.keysSince(mark)).toEqual([]);
  });

  it('a body of exactly the cap in bytes is measured in bytes, not characters', async () => {
    const { a } = await ready();
    const mark = a.store.writes.length;
    const res = await post(a, 'é'.repeat(MAX_ENVELOPE_BYTES / 2 + 1)); // fewer characters than the cap, more bytes
    expect(res.statusCode).toBe(413);
    expect(a.store.keysSince(mark)).toEqual([]);
  });

  it('garbage is a 400 and writes nothing', async () => {
    const { a } = await ready();
    const mark = a.store.writes.length;
    expect((await post(a, 'not json')).statusCode).toBe(400);
    expect((await post(a, '{}')).statusCode).toBe(400);
    expect(a.store.keysSince(mark)).toEqual([]);
  });

  it('a bad signature is a 401; the probe is neither decided nor charged, and the id is not claimed', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    await ask(b, orgA, SECRET_PROBE);
    const env = JSON.parse(lastProbeEnvelope(b)) as { sig: string; id: string; seq: number };
    const bad = JSON.stringify({
      ...env,
      id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      seq: env.seq + 1,
      sig: 'ab'.repeat(64),
    });
    const mark = a.store.writes.length;
    const res = await post(a, bad);
    expect(res.statusCode).toBe(401);
    expect(a.store.keysSince(mark)).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries).toHaveLength(1); // only the real probe's entry
  });

  it('a tampered body fails the signature (the body is covered)', async () => {
    const { a, raw } = await ready();
    const env = JSON.parse(raw) as { body: string; seq: number; id: string };
    const flipped = env.body.slice(0, 10) + (env.body[10] === 'A' ? 'B' : 'A') + env.body.slice(11);
    const mark = a.store.writes.length;
    const res = await post(
      a,
      JSON.stringify({ ...env, body: flipped, seq: env.seq + 1, id: '01ARZ3NDEKTSV4RRFFQ69G5FAW' }),
    );
    expect(res.statusCode).toBe(401);
    expect(a.store.keysSince(mark)).toEqual([]);
  });

  it('a sender that never paired is refused with 401, like a bad signature (SEC-08)', async () => {
    const { a } = await ready();
    const stranger = makeSite('c');
    const meA = await siteIdentity(a.deps);
    const meC = await siteIdentity(stranger.deps);
    await putPartner(stranger.deps, {
      id: meA.org,
      name: '',
      inboundUrl: a.url,
      signKey: meA.signKeyHex,
      sealKey: meA.sealKeyHex,
      lastSeqIn: 0,
      lastSeqOut: 0,
      state: 'active',
    });
    // A real, well-formed, signed envelope from a site A has never heard of.
    const env = await enqueue(stranger.deps, meA.org, {
      type: 'head',
      head: { org: meC.org, size: 0, root: '0', at: 'x', sig: 'ab'.repeat(64) },
    });
    const mark = a.store.writes.length;
    const res = await post(a, JSON.stringify(env));
    expect(res.statusCode).toBe(401);
    expect(a.store.keysSince(mark)).toEqual([]);
  });

  it('SEC-08: unknown sender, inactive sender, bad pairing MAC and bad signature get one identical answer', async () => {
    const { a, b, orgA, orgB } = await ready();
    const fresh = (id: string, seq: number) => (raw: string) => {
      const env = JSON.parse(raw) as Record<string, unknown>;
      return JSON.stringify({ ...env, id, seq });
    };
    // Bad signature: a valid envelope from B with its id and seq changed.
    const badSig = await post(a, fresh('01ARZ3NDEKTSV4RRFFQ69G5FAV', 99)(lastProbeEnvelope(b)));
    // Unknown sender: the same envelope as if from an org A never met.
    const env = JSON.parse(lastProbeEnvelope(b)) as Record<string, unknown>;
    const unknown = await post(a, JSON.stringify({ ...env, from: 'f'.repeat(32), id: '01ARZ3NDEKTSV4RRFFQ69G5FAW' }));
    // Pending sender with a control message and no pairing code: bad pairing MAC.
    const control = await enqueue(b.deps, orgA, { type: 'control', op: 'policy', data: {} });
    const stored = await getPartner(a.deps, orgB);
    if (stored === undefined) throw new Error('B is not a partner of A');
    await putPartner(a.deps, { ...stored, state: 'pending' });
    const badMac = await post(a, JSON.stringify(control));
    // Suspended sender.
    await putPartner(a.deps, { ...stored, state: 'suspended' });
    const inactive = await post(a, JSON.stringify(control));

    const seen = [badSig, unknown, badMac, inactive].map((r) => [r.statusCode, r.body]);
    expect(new Set(seen.map((s) => JSON.stringify(s))).size).toBe(1);
    expect(badSig.statusCode).toBe(401);
    // The site's own log still names the reason.
    for (const reason of ['bad-signature', 'unknown-sender', 'bad-pairing-mac', 'sender-not-active']) {
      expect(a.logs).toContain(JSON.stringify({ event: 'inbound.rejected', reason }));
    }
  });

  it('a replay of an accepted envelope answers 200 and changes nothing (idempotent, D-33)', async () => {
    const { a, orgB, raw } = await ready();
    const before = await loadAccount(a.deps, orgB, SCOPE);
    const mark = a.store.writes.length;
    const res = await post(a, raw);
    expect(res.statusCode).toBe(200);
    expect(a.store.keysSince(mark)).toEqual([]);
    expect(await loadAccount(a.deps, orgB, SCOPE)).toEqual(before);
  });

  it('only POST and GET are served; GET returns public keys and nothing else', async () => {
    const { a } = await ready();
    expect((await handleInbound(a.deps, { method: 'PUT', body: '{}' })).statusCode).toBe(405);
    const res = await handleInbound(a.deps, { method: 'GET' });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(JSON.parse(res.body) as object).sort()).toEqual(['org', 'sealKey', 'signKey']);
  });
});

describe('what is logged (constraints §5)', () => {
  it('no log line holds probe text, an envelope body or a key', async () => {
    const { a, b, raw } = await ready();
    const env = JSON.parse(raw) as { body: string };
    const all = [...a.logs, ...b.logs].join('\n');
    expect(all).not.toContain('requests where');
    expect(all).not.toContain(env.body);
    expect(all).not.toMatch(/[0-9a-f]{64}/); // no key, hash or signature
  });
});
