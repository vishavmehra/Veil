// Probe lifetime (flow.md §3.1): a charged probe nobody answers expires, the charge stands (D-08, I-2), an expired
// probe cannot be answered, and a probe envelope that is already too old is refused on receipt before anything is decided.
import { describe, expect, it } from 'vitest';
import { COST_SAME_BITS } from '@veil/core';
import { callResolver } from '../../src/resolvers';
import { loadAccount } from '../../src/state/ledger';
import { loadOutProbe, loadProbe } from '../../src/state/records';
import { PROBE_EXPIRY_MS } from '../../src/transport/lifetime';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import { ask, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

const HASH = 'a'.repeat(64);

async function paired(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a'); // data owner
  const b = makeSite('b'); // counterparty
  const { orgA, orgB } = await pair(a, b);
  return { a, b, orgA, orgB };
}

describe('a charged probe nobody answers expires', () => {
  it('the hourly sweep expires it: it leaves the inbox, cannot be answered, and the charge stands', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    const before = await loadAccount(a.deps, orgB, SCOPE);
    expect(before.spentBits).toBe(COST_SAME_BITS);

    a.clock.now += PROBE_EXPIRY_MS;
    expect(await onHeartbeat(a.deps)).toMatchObject({ expired: 1 });

    expect((await loadProbe(a.deps, id))?.status).toBe('expired');
    expect(await callResolver(a.deps, 'probe.inbox', { scope: SCOPE }, {})).toHaveLength(0);
    expect(
      await callResolver(a.deps, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH }, {}),
    ).toEqual({ ok: false });
    expect(await loadAccount(a.deps, orgB, SCOPE)).toEqual(before); // never refunded (I-2)
    expect(await callResolver(b.deps, 'answers.list', { scope: SCOPE }, {})).toHaveLength(0);
  });

  it('answering is refused even before the sweep has run', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    a.clock.now += PROBE_EXPIRY_MS;
    expect(
      await callResolver(a.deps, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH }, {}),
    ).toEqual({ ok: false });
    expect((await loadProbe(a.deps, id))?.status).toBe('expired');
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
  });

  it('listing the inbox expires what is due and keeps the rest', async () => {
    const { a, b, orgA } = await paired();
    await ask(b, orgA, PUBLIC_PROBE);
    a.clock.now += PROBE_EXPIRY_MS - 1;
    b.clock.now = a.clock.now;
    const fresh = await ask(b, orgA, PUBLIC_PROBE);
    a.clock.now += 1;
    const inbox = await callResolver(a.deps, 'probe.inbox', { scope: SCOPE }, {});
    expect(inbox.map((i) => i.probe.id)).toEqual([fresh]);
  });

  it('a probe answered one millisecond before its lifetime ends is answered', async () => {
    const { a, b, orgA } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    a.clock.now += PROBE_EXPIRY_MS - 1;
    expect(
      await callResolver(a.deps, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH }, {}),
    ).toEqual({ ok: true });
    expect((await loadProbe(a.deps, id))?.status).toBe('answered');
  });

  it('an answered probe is never expired afterwards', async () => {
    const { a, b, orgA } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    await callResolver(a.deps, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH }, {});
    a.clock.now += PROBE_EXPIRY_MS * 3;
    expect(await onHeartbeat(a.deps)).toMatchObject({ expired: 0 });
    expect((await loadProbe(a.deps, id))?.status).toBe('answered');
  });

  it('input that is not a probe id or a ticket scope is left to the resolver, which refuses it', async () => {
    const { a } = await paired();
    expect(
      await callResolver(a.deps, 'gate.recordAnswer', { probeId: 'x/../y', value: true, tick: 0, fileHash: HASH }, {}),
    ).toEqual({ ok: false });
    await expect(callResolver(a.deps, 'probe.inbox', { scope: 'relationship' }, {})).rejects.toThrow();
  });

  it('the asker also sees a delivered but unanswered probe as expired once its own lifetime has passed', async () => {
    const { b, orgA } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE); // delivered and charged at A, never answered
    b.clock.now += PROBE_EXPIRY_MS;
    expect(await onHeartbeat(b.deps)).toMatchObject({ expired: 1 });
    expect((await loadOutProbe(b.deps, id))?.status).toBe('expired');
  });
});

describe('a probe envelope that is too old is refused on receipt', () => {
  /** The probe envelope B posted to A (A was unreachable, so it was never delivered). */
  async function undelivered(): Promise<{ a: Site; orgB: string; raw: string }> {
    const { a, b, orgA, orgB } = await paired();
    a.down.value = true;
    await ask(b, orgA, SECRET_PROBE);
    const post = b.platform.http.sent.find(
      (r) => r.method === 'POST' && r.url === a.url && (JSON.parse(r.body as string) as { type: string }).type === 'probe',
    );
    a.down.value = false;
    return { a, orgB, raw: post?.body as string };
  }

  it('a fresh probe passes through and is decided and charged', async () => {
    const { a, orgB, raw } = await undelivered();
    const res = await handleInboundGuarded(a.deps, { method: 'POST', body: raw });
    expect(res.statusCode).toBe(200);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
  });

  it('one past its lifetime is a 410: nothing is decided, charged or written, and the id is not claimed', async () => {
    const { a, orgB, raw } = await undelivered();
    a.clock.now += PROBE_EXPIRY_MS;
    const mark = a.store.writes.length;
    const res = await handleInboundGuarded(a.deps, { method: 'POST', body: raw });
    expect(res.statusCode).toBe(410);
    expect(JSON.parse(res.body)).toEqual({ error: 'expired' });
    expect(a.store.keysSince(mark)).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries).toHaveLength(0);
    expect(a.logs.at(-1)).toBe(JSON.stringify({ event: 'inbound.rejected', reason: 'expired' }));
  });

  it('the age limit applies to probes only: an old envelope of another kind reaches the real handler', async () => {
    const { a, orgB, raw } = await undelivered();
    a.clock.now += PROBE_EXPIRY_MS;
    const probe = JSON.parse(raw) as Record<string, unknown>;
    const res = await handleInboundGuarded(a.deps, { method: 'POST', body: JSON.stringify({ ...probe, type: 'head' }) });
    expect(res.statusCode).toBe(401); // the signature covers the type: the real handler refused it, not the age check
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries).toHaveLength(0);
  });
});
