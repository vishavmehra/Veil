// AT-11 on the real inbound handler of a paired site: a replayed envelope, a bad signature (every field of the envelope
// altered in turn) and an out-of-order envelope are all stopped before any handler runs, and nothing changes: no store
// write, no ledger entry, no inbox item, no decision logged. The unit tests of the acceptance order are
// `test/protocol/acceptance.test.ts`; `test/backend/inbound.test.ts` covers replay and bad signature. Added here: an
// out-of-order envelope with a VALID signature (a later envelope arrives first), and the whole set side by side.
import { MAX_ENVELOPE_BYTES, probeSigningText, ulid } from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { siteIdentity } from '../../src/state/identity';
import { loadAccount } from '../../src/state/ledger';
import { enqueue } from '../../src/transport/outbox';
import { handleInbound } from '../../src/webtrigger/inbound';
import { ask, call, makeSite, pair, SCOPE, SECRET_PROBE, type Site } from '../backend/harness';

const post = (s: Site, body: string) => handleInbound(s.deps, { method: 'POST', body });

/** The last envelope of a type that `b` posted to `a`, as raw wire text. */
function lastEnvelope(b: Site, type: string): string {
  for (const r of [...b.platform.http.sent].reverse()) {
    if (r.method === 'POST' && r.body !== undefined && (JSON.parse(r.body) as { type: string }).type === type) return r.body;
  }
  throw new Error(`no ${type} envelope was sent`);
}

async function ready() {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA, orgB } = await pair(a, b);
  await ask(b, orgA, SECRET_PROBE); // one real probe, accepted and charged: 1 bit
  return { a, b, orgA, orgB, raw: lastEnvelope(b, 'probe') };
}

/** What would change if a handler ran: the keys written, the ledger and inbox of the ticket, the decisions logged. */
async function snapshot(a: Site, orgB: string) {
  return {
    writes: a.store.writes.length,
    ledger: await loadAccount(a.deps, orgB, SCOPE),
    relationship: await loadAccount(a.deps, orgB, 'relationship'),
    inbox: (await call(a, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id),
    decisions: a.logs.filter((l) => l.includes('gate.decided')).length,
  };
}

describe('AT-11: replay, bad signature and out-of-order envelopes change nothing', () => {
  it('a replay of an accepted envelope is answered and dropped: no write, no second charge, no second decision', async () => {
    const { a, orgB, raw } = await ready();
    const before = await snapshot(a, orgB);
    expect(before.ledger.spentBits).toBe(1);
    for (let i = 0; i < 3; i++) expect((await post(a, raw)).statusCode).toBe(200); // idempotent (D-33)
    expect(await snapshot(a, orgB)).toEqual(before);
  });

  it('a bad signature is a 401 whichever part of the envelope was altered, and nothing changes', async () => {
    const { a, b, orgA, orgB } = await ready();
    const fresh = await enqueue(b.deps, orgA, { type: 'control', op: 'policy', data: {} }); // valid, never delivered
    const wire = JSON.parse(JSON.stringify(fresh)) as Record<string, unknown>;
    const flip = (s: string): string => s.slice(0, 8) + (s[8] === 'A' ? 'B' : 'A') + s.slice(9);
    const alterations: [string, Record<string, unknown>][] = [
      ['signature', { sig: 'ab'.repeat(64) }],
      ['signature flipped', { sig: String(wire['sig']).slice(0, 8) + (String(wire['sig'])[8] === 'a' ? 'b' : 'a') + String(wire['sig']).slice(9) }],
      ['body', { body: flip(String(wire['body'])) }],
      ['seq', { seq: Number(wire['seq']) + 1 }],
      ['id', { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }],
      ['type', { type: 'head' }],
    ];
    const before = await snapshot(a, orgB);
    for (const [what, patch] of alterations) {
      const res = await post(a, JSON.stringify({ ...wire, ...patch }));
      expect(res.statusCode, what).toBe(401);
    }
    expect(await snapshot(a, orgB)).toEqual(before);
    // The unaltered envelope would have been accepted: the refusals above are about the alterations, not the setup.
    expect((await post(a, JSON.stringify(wire))).statusCode).toBe(200);
  });

  it('an envelope addressed to another site, and one from a site never paired, are refused and change nothing', async () => {
    const { a, b, orgB } = await ready();
    const stranger = makeSite('c');
    const before = await snapshot(a, orgB);
    const meC = await siteIdentity(stranger.deps);
    const env = JSON.parse(lastEnvelope(b, 'probe')) as Record<string, unknown>;
    expect((await post(a, JSON.stringify({ ...env, to: meC.org }))).statusCode).toBe(404); // wrong recipient
    expect((await post(a, JSON.stringify({ ...env, from: meC.org }))).statusCode).toBe(401); // unknown sender
    expect(await snapshot(a, orgB)).toEqual(before);
  });

  it('a validly signed envelope that arrives after a later one is refused as stale: no handler runs, nothing is charged', async () => {
    const { a, b, orgA, orgB } = await ready();
    const me = await siteIdentity(b.deps);
    const id = ulid(b.deps.now(), b.deps.rand(10));
    const text = SECRET_PROBE;
    const sig = hex(sign(utf8(probeSigningText({ id, text, schemaId: 'har/1' })), me.sign.secretKey));
    // Two envelopes from B, both signed and numbered in order, neither delivered yet: the probe first, a no-op after it.
    const first = await enqueue(b.deps, orgA, { type: 'probe', scope: SCOPE, probe: { id, text, schemaId: 'har/1', sender: me.org, sig } });
    const second = await enqueue(b.deps, orgA, { type: 'control', op: 'policy', data: {} });
    expect(second.seq).toBe(first.seq + 1);

    // The later one arrives first and is accepted (a gap is allowed); the earlier one is then behind the counter.
    expect((await post(a, JSON.stringify(second))).statusCode).toBe(200);
    const before = await snapshot(a, orgB);
    const res = await post(a, JSON.stringify(first));
    expect(res.statusCode).toBe(409);
    expect(a.logs).toContain(JSON.stringify({ event: 'inbound.rejected', reason: 'stale-seq' }));
    expect(await snapshot(a, orgB)).toEqual(before);
    expect(before.inbox).not.toContain(id); // the probe was never decided
    expect(before.ledger.spentBits).toBe(1); // still only the first real probe's bit
  });

  it('oversize and garbage bodies are refused before any parsing of the envelope, and change nothing', async () => {
    const { a, orgB } = await ready();
    const before = await snapshot(a, orgB);
    expect((await post(a, 'x'.repeat(MAX_ENVELOPE_BYTES + 1))).statusCode).toBe(413);
    expect((await post(a, '{"not":"an envelope"}')).statusCode).toBe(400);
    expect(await snapshot(a, orgB)).toEqual(before);
  });
});
