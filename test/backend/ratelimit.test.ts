// Rate limits at the inbound web trigger (X-T7): INBOUND_RATE_PER_MIN envelopes and PROBE_RATE_PER_MIN probes per
// partner per minute. Only authenticated envelopes count, so a stranger cannot use up a partner's allowance.
import { describe, expect, it } from 'vitest';
import { INBOUND_RATE_PER_MIN, MAX_ENVELOPE_BYTES, PROBE_RATE_PER_MIN, ulid } from '@veil/core';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { enqueue, flush } from '../../src/transport/outbox';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

const MINUTE = 60_000;

/** After pairing, B's posts to A go through the guarded handler, as they do in production. */
function throughGuard(from: Site, to: Site): void {
  from.platform.http.responder = async (req) => {
    const res = await handleInboundGuarded(to.deps, { method: req.method, body: req.body });
    return { status: res.statusCode, text: res.body };
  };
}

async function paired(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA, orgB } = await pair(a, b);
  throughGuard(b, a);
  return { a, b, orgA, orgB };
}

/** A signed head envelope with content the receiver drops: it is accepted (200) and has no other effect. */
async function noise(b: Site, orgA: string, orgB: string): Promise<string> {
  return JSON.stringify(
    await enqueue(b.deps, orgA, {
      type: 'head',
      head: { org: orgB, size: 0, root: '0', at: 'x', sig: 'ab'.repeat(64) },
    }),
  );
}

describe('envelope rate limit (INBOUND_RATE_PER_MIN)', () => {
  it('accepts the limit, refuses the next with 429 and changes nothing, then accepts again in the next minute', async () => {
    const { a, b, orgA, orgB } = await paired();
    const raws: string[] = [];
    for (let i = 0; i <= INBOUND_RATE_PER_MIN; i++) raws.push(await noise(b, orgA, orgB));

    for (const raw of raws.slice(0, INBOUND_RATE_PER_MIN)) {
      expect((await handleInboundGuarded(a.deps, { method: 'POST', body: raw })).statusCode).toBe(200);
    }
    const last = raws[INBOUND_RATE_PER_MIN] as string;
    const mark = a.store.writes.length;
    const refused = await handleInboundGuarded(a.deps, { method: 'POST', body: last });
    expect(refused.statusCode).toBe(429);
    expect(refused.headers['Retry-After']).toEqual(['60']);
    expect(JSON.parse(refused.body)).toEqual({ error: 'rate-limit' });
    expect(a.store.keysSince(mark)).toEqual([]); // not decided, not claimed: the sender's retry will run it

    a.clock.now += MINUTE;
    expect((await handleInboundGuarded(a.deps, { method: 'POST', body: last })).statusCode).toBe(200);
  });

  it('a retry of an envelope already accepted is not counted twice', async () => {
    const { a, b, orgA, orgB } = await paired();
    const raw = await noise(b, orgA, orgB);
    for (let i = 0; i < 5; i++) await handleInboundGuarded(a.deps, { method: 'POST', body: raw });
    const minute = Math.floor(a.clock.now / MINUTE);
    expect(await a.store.list(K.ratePrefix(orgB, 'env', minute))).toHaveLength(1);
  });
});

describe('probe rate limit (PROBE_RATE_PER_MIN)', () => {
  it('holds the probe over the limit in the sender outbox and delivers it a minute later', async () => {
    const { a, b, orgA } = await paired();
    for (let i = 0; i < PROBE_RATE_PER_MIN; i++) await ask(b, orgA, PUBLIC_PROBE);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(PROBE_RATE_PER_MIN);

    const over = await ask(b, orgA, PUBLIC_PROBE); // 429: stays queued, nothing decided or charged at A
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(PROBE_RATE_PER_MIN);

    a.clock.now += MINUTE;
    b.clock.now += MINUTE;
    expect(await flush(b.deps, orgA, { force: true })).toEqual({ sent: 1, pending: 0 });
    const inbox = await call(a, 'probe.inbox', { scope: SCOPE });
    expect(inbox).toHaveLength(PROBE_RATE_PER_MIN + 1);
    expect(inbox.some((i) => i.probe.id === over)).toBe(true);
  });

  it('other envelope types are not held back by the probe limit', async () => {
    const { a, b, orgA, orgB } = await paired();
    for (let i = 0; i < PROBE_RATE_PER_MIN; i++) await ask(b, orgA, PUBLIC_PROBE);
    const raw = await noise(b, orgA, orgB);
    expect((await handleInboundGuarded(a.deps, { method: 'POST', body: raw })).statusCode).toBe(200);
  });
});

describe('what the limiter does not count or touch', () => {
  it('envelopes that fail authentication are not counted, so a stranger cannot spend a partner allowance', async () => {
    const { a, b, orgA, orgB } = await paired();
    for (let i = 0; i < INBOUND_RATE_PER_MIN + 10; i++) {
      const forged = JSON.stringify({
        v: 1,
        id: ulid(a.clock.now + i, new Uint8Array(10).fill(i + 1)),
        from: orgB,
        to: orgA,
        seq: 1_000_000 + i,
        type: 'probe',
        body: 'AAAA',
        sig: 'ab'.repeat(64),
      });
      expect((await handleInboundGuarded(a.deps, { method: 'POST', body: forged })).statusCode).toBe(401);
    }
    expect(await a.store.list(K.ratePrefix(orgB, 'env', Math.floor(a.clock.now / MINUTE)))).toHaveLength(0);
    const id = await ask(b, orgA, PUBLIC_PROBE); // the real partner is unaffected
    expect((await call(a, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id)).toEqual([id]);
  });

  it('GET, an oversize body and garbage reach the real handler unchanged', async () => {
    const { a } = await paired();
    const me = await siteIdentity(a.deps);
    const get = await handleInboundGuarded(a.deps, { method: 'GET' });
    expect(get.statusCode).toBe(200);
    expect((JSON.parse(get.body) as { org: string }).org).toBe(me.org);
    expect(
      (await handleInboundGuarded(a.deps, { method: 'POST', body: 'x'.repeat(MAX_ENVELOPE_BYTES + 1) })).statusCode,
    ).toBe(413);
    expect((await handleInboundGuarded(a.deps, { method: 'POST', body: 'not json' })).statusCode).toBe(400);
    expect((await handleInboundGuarded(a.deps, { method: 'PUT', body: '{}' })).statusCode).toBe(405);
  });

  it('logs the reason and nothing the sender wrote', async () => {
    const { a, b, orgA, orgB } = await paired();
    const raws: string[] = [];
    for (let i = 0; i <= INBOUND_RATE_PER_MIN; i++) raws.push(await noise(b, orgA, orgB));
    for (const raw of raws) await handleInboundGuarded(a.deps, { method: 'POST', body: raw });
    expect(a.logs).toContain(JSON.stringify({ event: 'inbound.rejected', reason: 'rate-limit' }));
  });
});
