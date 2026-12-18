// The customer's list of verified dates is read from the Inspector timeline (the resolver table is closed, D-40).
import { describe, expect, it } from 'vitest';
import type { Crossing, CrossingPage } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { COPY } from '../../static/shared/copy';
import { boundStatement, loadCrossings, receivedBounds, upstreamLines } from '../../static/shared/received-bounds';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const proof = (n: number, days: number, milestoneRef: string, issueKey = 'CUST-7'): Crossing => ({
  n,
  at: `2026-12-18T09:0${n}:00Z`,
  kind: 'proof',
  ref: `p${n}`,
  costBits: 4,
  verifiedBound: { days, issueKey, milestoneRef },
});
const other = (n: number, kind: Crossing['kind']): Crossing => ({ n, at: '2026-12-18T09:00:00Z', kind, ref: `x${n}`, costBits: 0 });

describe('receivedBounds', () => {
  it('lists only verified bounds, not proofs this site sent or other crossings', () => {
    const sent: Crossing = { n: 1, at: 'x', kind: 'proof', ref: 'sent', costBits: 4 };
    expect(receivedBounds([other(0, 'probe'), sent, other(2, 'head')])).toEqual([]);
  });

  it('keeps the newest bound per milestone, newest first', () => {
    const rows = [proof(0, 10, 'm1'), proof(1, 7, 'm2', 'CUST-8'), proof(2, 5, 'm1')];
    expect(receivedBounds(rows)).toEqual([
      { days: 5, issueKey: 'CUST-7', milestoneRef: 'm1', at: '2026-12-18T09:02:00Z', n: 2 },
      { days: 7, issueKey: 'CUST-8', milestoneRef: 'm2', at: '2026-12-18T09:01:00Z', n: 1 },
    ]);
  });
});

// P1 item 3: each date says what its own circuit shows, whichever circuit this site proves with.
describe('receivedBounds and boundStatement: which statement a date makes', () => {
  const staffed = (n: number, days: number): Crossing => {
    const c = proof(n, days, 'm1');
    return { ...c, verifiedBound: { days, issueKey: 'CUST-7', milestoneRef: 'm1', circuit: 'staffed' } };
  };

  it('carries the circuit of the newest date, and none for a row from before it was recorded', () => {
    expect(receivedBounds([proof(0, 10, 'm1'), staffed(1, 7)])[0]?.circuit).toBe('staffed');
    expect(receivedBounds([staffed(0, 7), proof(1, 10, 'm1')])[0]?.circuit).toBeUndefined();
  });

  it('says the parallel line for a parallel date, and the staffed lines with what they do not show for a staffed one', () => {
    expect(boundStatement('parallel')).toEqual([COPY['tx.bound.parallel']]);
    expect(boundStatement('staffed')).toEqual([COPY['tx.bound.staffed'], COPY['tx.bound.staffed.not']]);
    expect(boundStatement('staffed').join(' ')).not.toContain('parallel');
  });
});

describe('receivedBounds: two hops', () => {
  const SUB = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';
  const withSub = (n: number, days: number, subDays: number): Crossing => ({
    ...proof(n, days, 'm1'),
    upstream: { days: subDays, org: SUB },
  });

  it('carries the sub-supplier date of the row, so the list can say the date includes one', () => {
    expect(receivedBounds([withSub(0, 10, 7)])).toEqual([
      { days: 10, issueKey: 'CUST-7', milestoneRef: 'm1', at: '2026-12-18T09:00:00Z', n: 0, upstream: { days: 7, org: SUB } },
    ]);
  });

  it('follows the newest date: a later one without a sub-supplier date drops the line', () => {
    const [newest] = receivedBounds([withSub(0, 10, 7), proof(1, 5, 'm1')]);
    expect(newest?.days).toBe(5);
    expect(newest?.upstream).toBeUndefined();
  });

  it('a row that carries a sub-supplier date but no verified bound of its own is not listed', () => {
    const sent: Crossing = { n: 0, at: 'x', kind: 'proof', ref: 'sent', costBits: 8, upstream: { days: 7, org: SUB } };
    expect(receivedBounds([sent])).toEqual([]);
  });
});

describe('upstreamLines: what the list says about a sub-supplier date', () => {
  const SUB = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';
  const row = { days: 10, issueKey: 'CUST-7', milestoneRef: 'm1', at: 'x', n: 0 };

  it('says nothing for a date without one', () => {
    expect(upstreamLines(row, 'Supplier')).toEqual([]);
  });

  it('says the date includes one, names it by its key only, and says what Veil cannot check', () => {
    const [includes, who, limit] = upstreamLines({ ...row, upstream: { days: 7, org: SUB } }, 'Supplier');
    expect(includes).toBe('Includes a date from a sub-supplier: within 7 working days.');
    expect(who).toContain('f0e1d2c3'); // a short form of the key, never a name
    expect(who).toContain('Supplier vouches');
    expect(limit).toContain('cannot check that Supplier');
  });
});

describe('loadCrossings', () => {
  it('follows the cursor to the last page', async () => {
    const pages: Record<string, CrossingPage> = {
      start: { items: [other(0, 'probe')], next: '1' },
      '1': { items: [other(1, 'answer')], next: '2' },
      '2': { items: [proof(2, 5, 'm1')], next: null },
    };
    const asked: (string | null)[] = [];
    const invoke: Invoke = (_name, request) => {
      const cursor = (request as { cursor: string | null }).cursor;
      asked.push(cursor);
      return Promise.resolve(pages[cursor ?? 'start'] as never);
    };
    const all = await loadCrossings(invoke, PARTNER);
    expect(all.map((c) => c.n)).toEqual([0, 1, 2]);
    expect(asked).toEqual([null, '1', '2']);
    expect(receivedBounds(all)).toHaveLength(1);
  });
});
