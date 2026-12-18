import { describe, expect, it } from 'vitest';
import { OUTBOX_RETRY_MS } from '@veil/core';
import { K } from '../../src/state/keys';
import { flush } from '../../src/transport/outbox';
import { ask, call, makeSite, orgOf, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

/** The envelopes B posted to A after `from` requests, as (seq, id). */
const postedTo = (b: Site, a: Site, from: number): { seq: number; id: string }[] =>
  b.platform.http.sent
    .slice(from)
    .filter((r) => r.method === 'POST' && r.url === a.url)
    .map((r) => JSON.parse(r.body as string) as { seq: number; id: string });

describe('outbox is stop-and-wait (D-33)', () => {
  it('sends one envelope, waits for its 2xx, retries the same envelope, then sends the rest in order', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    a.down.value = true;
    const mark = b.platform.http.sent.length;

    for (let i = 0; i < 3; i++) await ask(b, orgA, PUBLIC_PROBE);

    // Three envelopes are queued, but only the first was ever tried: the sender does not run ahead of an unacknowledged one.
    const first = postedTo(b, a, mark);
    expect(first).toHaveLength(1);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(0);

    // Before the backoff has passed, a flush sends nothing.
    b.clock.now += OUTBOX_RETRY_MS.initial - 1;
    expect(await flush(b.deps, await orgOf(a))).toMatchObject({ sent: 0, pending: 3 });
    expect(postedTo(b, a, mark)).toHaveLength(1);

    // The partner is back; after the backoff everything goes, in order, and the retry is the very same envelope.
    a.down.value = false;
    b.clock.now += 2;
    expect(await flush(b.deps, await orgOf(a))).toEqual({ sent: 3, pending: 0 });
    const all = postedTo(b, a, mark);
    expect(all).toHaveLength(4);
    expect(all[1]).toEqual(first[0]);
    expect(all.slice(1).map((e) => e.seq)).toEqual([
      first[0]?.seq,
      (first[0]?.seq ?? 0) + 1,
      (first[0]?.seq ?? 0) + 2,
    ]);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(3);
  });

  it('a non-2xx answer is a failure: the same envelope stays at the head of the queue', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const original = b.platform.http.responder;
    b.platform.http.responder = async () => ({ status: 503, text: '' });
    const mark = b.platform.http.sent.length;
    await ask(b, orgA, PUBLIC_PROBE);
    b.platform.http.responder = original;
    expect(postedTo(b, a, mark)).toHaveLength(1);
    expect(await flush(b.deps, orgA, { force: true })).toEqual({ sent: 1, pending: 0 });
    const posts = postedTo(b, a, mark);
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
  });

  it('the retry delay doubles after each failure and stops growing at the cap', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    a.down.value = true;
    await ask(b, orgA, PUBLIC_PROBE);
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      const [queued] = (
        await b.store.list<{ nextAt: number; delivered: boolean }>(K.outboxPrefix(orgA))
      ).filter((r) => !r.value.delivered);
      const due = queued?.value.nextAt ?? 0;
      delays.push(due - b.clock.now);
      b.clock.now = due;
      await flush(b.deps, orgA);
    }
    expect(delays[0]).toBe(OUTBOX_RETRY_MS.initial);
    expect(delays[1]).toBe(OUTBOX_RETRY_MS.initial * OUTBOX_RETRY_MS.factor);
    expect(Math.max(...delays)).toBe(OUTBOX_RETRY_MS.max);
    expect(delays[delays.length - 1]).toBe(OUTBOX_RETRY_MS.max);
  });

  it('a second delivery of an already delivered envelope is not run twice at the receiver', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    await ask(b, orgA, PUBLIC_PROBE);
    const probes = (await call(a, 'probe.inbox', { scope: SCOPE })).length;
    await flush(b.deps, orgA, { force: true });
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(probes);
  });
});
