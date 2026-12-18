// Outbox permanent failure (D-33): after OUTBOX_EXPIRY_MS an undelivered envelope is given up on, the Inspector shows
// it did not arrive (I-3), and the stop-and-wait queue moves on to the next envelope.
import { describe, expect, it } from 'vitest';
import { ulid } from '@veil/core';
import { K } from '../../src/state/keys';
import { loadOutProbe } from '../../src/state/records';
import { OUTBOX_EXPIRY_MS, ulidTimeMs } from '../../src/transport/lifetime';
import { flush } from '../../src/transport/outbox';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE } from './harness';

interface QueuedRow {
  env: { id: string; seq: number };
  failed?: boolean;
  delivered: boolean;
}

const rowsOf = async (site: ReturnType<typeof makeSite>, partner: Parameters<typeof K.outboxPrefix>[0]): Promise<QueuedRow[]> =>
  (await site.store.list<QueuedRow>(K.outboxPrefix(partner))).map((r) => r.value);

describe('outbox gives up on an envelope after OUTBOX_EXPIRY_MS', () => {
  it('marks it failed, shows it in the Inspector, and sends the next envelope', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const paired = (await rowsOf(b, orgA)).length; // pairing traffic already in the outbox
    a.down.value = true;
    const first = await ask(b, orgA, PUBLIC_PROBE);
    b.clock.now += OUTBOX_EXPIRY_MS - 1;
    const second = await ask(b, orgA, PUBLIC_PROBE); // queued behind the first, which is one millisecond from expiring
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(0);

    b.clock.now += 2;
    a.down.value = false;
    expect(await flush(b.deps, orgA)).toEqual({ sent: 1, pending: 0 }); // the first is dropped, the second delivered
    const inbox = await call(a, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.probe.id)).toEqual([second]);

    const timeline = await call(b, 'inspector.timeline', { partner: orgA, cursor: null });
    const undelivered = timeline.items.filter((c) => c.kind === 'undelivered');
    expect(undelivered).toHaveLength(1);
    expect(undelivered[0]).toMatchObject({ ref: first, costBits: 0 });
    // The row made when the probe was queued is still there: nothing is rewritten, the failure is added (I-3, I-5 spirit).
    expect(timeline.items.filter((c) => c.kind === 'probe').map((c) => c.ref)).toEqual([first, second]);

    expect((await loadOutProbe(b.deps, first))?.status).toBe('expired');
    expect((await loadOutProbe(b.deps, second))?.status).toBe('sent');
    const rows = (await rowsOf(b, orgA)).slice(paired);
    expect(rows.map((r) => ({ failed: r.failed === true, delivered: r.delivered }))).toEqual([
      { failed: true, delivered: false },
      { failed: false, delivered: true },
    ]);
  });

  it('does not try the failed envelope again, and a later envelope never reuses its sequence slot', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const paired = (await rowsOf(b, orgA)).length;
    a.down.value = true;
    await ask(b, orgA, PUBLIC_PROBE);
    b.clock.now += OUTBOX_EXPIRY_MS;
    expect(await flush(b.deps, orgA)).toEqual({ sent: 0, pending: 0 });
    a.down.value = false;
    const posts = b.platform.http.sent.length;
    expect(await flush(b.deps, orgA, { force: true })).toEqual({ sent: 0, pending: 0 });
    expect(b.platform.http.sent).toHaveLength(posts); // nothing was posted: the failed envelope is not retried

    await ask(b, orgA, PUBLIC_PROBE);
    const seqs = (await rowsOf(b, orgA)).slice(paired).map((r) => r.env.seq);
    expect(new Set(seqs).size).toBe(2);
    expect(seqs[1]).toBeGreaterThan(seqs[0] as number);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(1); // the gap in sequence numbers is accepted
  });

  it('an answer that cannot be delivered is shown against the question it answered', async () => {
    const a = makeSite('a'); // data owner
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const id = await ask(b, orgA, PUBLIC_PROBE);
    b.down.value = true;
    await call(a, 'gate.recordAnswer', { probeId: id, value: 0, tick: 0, fileHash: 'a'.repeat(64) });
    a.clock.now += OUTBOX_EXPIRY_MS;
    b.down.value = false;
    await flush(a.deps, orgB);
    const timeline = await call(a, 'inspector.timeline', { partner: orgB, cursor: null });
    expect(timeline.items.filter((c) => c.kind === 'undelivered').map((c) => c.ref)).toEqual([id]);
    expect(await call(b, 'answers.list', { scope: SCOPE })).toHaveLength(0);
  });

  it('logs only the partner, the sequence number and the type', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    a.down.value = true;
    await ask(b, orgA, PUBLIC_PROBE);
    b.clock.now += OUTBOX_EXPIRY_MS;
    await flush(b.deps, orgA);
    const line = b.logs.find((l) => l.includes('outbox.expired'));
    expect(JSON.parse(line ?? '{}')).toEqual({ event: 'outbox.expired', partner: orgA, seq: expect.any(Number), type: 'probe' });
    expect(b.logs.join('\n')).not.toContain('requests where');
  });
});

describe('ulidTimeMs', () => {
  it('reads back the time a ULID was made with, and rejects anything else', () => {
    const t = Date.UTC(2026, 11, 17, 9, 30, 15, 123);
    expect(ulidTimeMs(ulid(t, new Uint8Array(10)))).toBe(t);
    expect(ulidTimeMs(ulid(0, new Uint8Array(10)))).toBe(0);
    expect(ulidTimeMs('not-a-ulid')).toBeUndefined();
    expect(ulidTimeMs('')).toBeUndefined();
  });
});
