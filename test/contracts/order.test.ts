// Contract P-14 (constraints §3): the order of steps on a probe, as seen in the order of storage writes.
//   decide -> charge (ledger entries on disk) -> record -> anything leaves the site.
// A failure after the charge never refunds it (I-2). Protected: change only with the owner's approval.
import { describe, expect, it } from 'vitest';
import { COST_SAME_BITS } from '@veil/core';
import { markWithheld } from '../../src/resolvers/gate';
import { loadAccount } from '../../src/state/ledger';
import { loadProbe } from '../../src/state/records';
import {
  ask,
  call,
  makeSite,
  pair,
  PUBLIC_PROBE,
  SCOPE,
  SEALED_PROBE,
  SECRET_PROBE,
  type Site,
} from '../backend/harness';

const HASH = 'c'.repeat(64);
const LEDGER_ENTRY = /^ledger:[0-9a-f]{32}:.+:\d+$/;
const indexOfKey = (keys: string[], test: (k: string) => boolean): number => keys.findIndex(test);

async function paired(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a'); // data owner: the gate runs here
  const b = makeSite('b'); // counterparty
  const { orgA, orgB } = await pair(a, b);
  return { a, b, orgA, orgB };
}

describe('P-14: the charge is on disk before the probe is recorded or anything is sent', () => {
  it('a released probe: ledger entries, then the probe record, then the transcript, then the crossing', async () => {
    const { a, b, orgA } = await paired();
    const mark = a.store.writes.length;
    const id = await ask(b, orgA, SECRET_PROBE);
    const keys = a.store.keysSince(mark);

    const ledger = keys.map((k, i) => (LEDGER_ENTRY.test(k) ? i : -1)).filter((i) => i >= 0);
    const probe = indexOfKey(keys, (k) => k === `probe:${id}`);
    const transcript = indexOfKey(keys, (k) => k.startsWith('tx:'));
    const crossing = indexOfKey(keys, (k) => k.startsWith('crossing:'));
    expect(ledger).toHaveLength(2); // the ticket account and the relationship account
    expect(probe).toBeGreaterThan(-1);
    expect(Math.max(...ledger)).toBeLessThan(probe);
    expect(probe).toBeLessThan(transcript);
    expect(transcript).toBeLessThan(crossing);
  });

  it('a refused probe is charged nothing but is still written first, and the asker is told only after that', async () => {
    const { a, b, orgA, orgB } = await paired();
    const mark = a.store.writes.length;
    const id = await ask(b, orgA, SEALED_PROBE);
    const keys = a.store.keysSince(mark);

    const lastLedger = Math.max(...keys.map((k, i) => (LEDGER_ENTRY.test(k) ? i : -1)));
    const probe = indexOfKey(keys, (k) => k === `probe:${id}`);
    const notice = indexOfKey(keys, (k) => k.startsWith(`outbox:${orgB}:`));
    expect(lastLedger).toBeGreaterThan(-1);
    expect(lastLedger).toBeLessThan(probe);
    expect(probe).toBeLessThan(notice);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(0);
  });

  it('nothing is ever sent before the charge: across a whole exchange the first outbox write follows the first ledger write', async () => {
    const { a, b, orgA, orgB } = await paired();
    const mark = a.store.writes.length;
    const id = await ask(b, orgA, SECRET_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH });
    const keys = a.store.keysSince(mark);
    const firstLedger = indexOfKey(keys, (k) => LEDGER_ENTRY.test(k));
    const firstSend = indexOfKey(keys, (k) => k.startsWith(`outbox:${orgB}:`));
    expect(firstLedger).toBeGreaterThan(-1);
    expect(firstSend).toBeGreaterThan(firstLedger);
    expect(keys.filter((k) => k.startsWith('answer:'))).toHaveLength(1);
  });

  it('answering writes no ledger entry: the cost was paid when the probe was decided, once', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    const mark = a.store.writes.length;
    await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH });
    expect(a.store.keysSince(mark).filter((k) => LEDGER_ENTRY.test(k))).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
  });
});

describe('I-2: a failure after the charge does not refund it', () => {
  it('an answer that does not fit the shape is rejected, writes nothing, and the charge stands', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE); // shape: bool
    const mark = a.store.writes.length;
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 3, tick: 0, fileHash: HASH })).toEqual({
      ok: false,
    });
    expect(a.store.keysSince(mark)).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    expect((await loadProbe(a.deps, id))?.status).toBe('charged');
  });

  it('a probe the owner withholds keeps its charge, and the asker is told', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    const mark = a.store.writes.length;
    expect(await markWithheld(a.deps, id)).toBe(true);
    expect(a.store.writes.slice(mark).filter((w) => w.op === 'delete')).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    expect((await loadProbe(a.deps, id))?.status).toBe('withheld');
    // It cannot be answered afterwards, and answering does not undo the charge either.
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH })).toEqual(
      { ok: false },
    );
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    expect(await call(b, 'answers.list', { scope: SCOPE })).toEqual([]);
  });

  it('a ledger entry is written once and never rewritten or deleted, whatever happens to the probe', async () => {
    const { a, b, orgA, orgB } = await paired();
    const answered = await ask(b, orgA, SECRET_PROBE);
    const withheld = await ask(b, orgA, SECRET_PROBE);
    await ask(b, orgA, SEALED_PROBE);
    await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: answered, value: true, tick: 0, fileHash: HASH });
    await markWithheld(a.deps, withheld);
    await call(a, 'ledger.setBudget', { partner: orgB, scope: SCOPE, budgetBits: 9 });

    const onEntries = a.store.writes.filter((w) => LEDGER_ENTRY.test(w.key));
    expect(onEntries.length).toBeGreaterThan(0);
    expect(onEntries.every((w) => w.op === 'create')).toBe(true);
    expect(new Set(onEntries.map((w) => w.key)).size).toBe(onEntries.length);
  });
});
