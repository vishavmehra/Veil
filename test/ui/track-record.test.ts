// The track record the Partners page shows: held bounds read from the Inspector timeline (the resolver table is closed,
// D-40), the customer's own tickets read as the user, scored by the pure core function. Nothing is sent anywhere.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Crossing, CrossingPage, TicketState } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import {
  heldBounds,
  loadTrackRecord,
  ticketFromIssue,
  type ReadTicket,
} from '../../static/shared/track-record';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const MON = '2026-12-21T09:00:00Z';

const proof = (n: number, days: number, milestoneRef: string, issueKey: string, at = MON): Crossing => ({
  n,
  at,
  kind: 'proof',
  ref: `p${n}`,
  costBits: 4,
  verifiedBound: { days, issueKey, milestoneRef },
});

describe('heldBounds', () => {
  it('lists every verified bound, not only the newest per milestone, and none of the other crossings', () => {
    const sent: Crossing = { n: 0, at: MON, kind: 'proof', ref: 'sent', costBits: 4 };
    const probe: Crossing = { n: 1, at: MON, kind: 'probe', ref: 'q', costBits: 0 };
    const rows = heldBounds([sent, probe, proof(2, 10, 'm1', 'CUST-7'), proof(3, 5, 'm1', 'CUST-7', '2026-12-28T09:00:00Z')]);
    expect(rows).toEqual([
      { days: 10, issueKey: 'CUST-7', milestoneRef: 'm1', verifiedAt: Date.parse(MON) },
      { days: 5, issueKey: 'CUST-7', milestoneRef: 'm1', verifiedAt: Date.parse('2026-12-28T09:00:00Z') },
    ]);
  });

  it('skips a row whose time cannot be read', () => {
    expect(heldBounds([proof(0, 10, 'm1', 'CUST-7', 'not a time')])).toEqual([]);
  });
});

describe('ticketFromIssue', () => {
  const issue = (resolutiondate: unknown): unknown => ({ fields: { resolutiondate } });

  it('reads Jira time stamps, including the +0000 form the REST API uses', () => {
    expect(ticketFromIssue(issue('2026-12-23T09:30:00.000+0000'))).toEqual({
      kind: 'resolved',
      at: Date.parse('2026-12-23T09:30:00Z'),
    });
    expect(ticketFromIssue(issue('2026-12-23T15:00:00.000+0530'))).toEqual({
      kind: 'resolved',
      at: Date.parse('2026-12-23T09:30:00Z'),
    });
    expect(ticketFromIssue(issue('2026-12-23T09:30:00Z'))).toEqual({ kind: 'resolved', at: Date.parse('2026-12-23T09:30:00Z') });
  });

  it('is open when the ticket has no resolution date', () => {
    expect(ticketFromIssue(issue(null))).toEqual({ kind: 'open' });
  });

  it('is unreadable for anything else: no fields, no field, a value that is not a time', () => {
    expect(ticketFromIssue(undefined)).toEqual({ kind: 'unreadable' });
    expect(ticketFromIssue('x')).toEqual({ kind: 'unreadable' });
    expect(ticketFromIssue({})).toEqual({ kind: 'unreadable' });
    expect(ticketFromIssue({ fields: {} })).toEqual({ kind: 'unreadable' });
    expect(ticketFromIssue(issue('yesterday'))).toEqual({ kind: 'unreadable' });
    expect(ticketFromIssue(issue(42))).toEqual({ kind: 'unreadable' });
  });
});

describe('loadTrackRecord', () => {
  const timeline: Crossing[] = [
    proof(0, 3, 'a', 'CUST-1'),
    proof(1, 10, 'b', 'CUST-2', '2026-12-22T09:00:00Z'),
    proof(2, 5, 'c', 'CUST-1', '2026-12-23T09:00:00Z'), // the same ticket again: read once
    { n: 3, at: MON, kind: 'probe', ref: 'q', costBits: 0 },
  ];
  // Two pages, to show the cursor is followed.
  const invoke: Invoke = (_name, request) => {
    const cursor = (request as { cursor: string | null }).cursor;
    const page: CrossingPage =
      cursor === null ? { items: timeline.slice(0, 2), next: '2' } : { items: timeline.slice(2), next: null };
    return Promise.resolve(page as never);
  };
  const now = Date.parse('2027-01-29T09:00:00Z');

  let asked: string[];
  beforeEach(() => {
    asked = [];
  });

  it('reads each ticket once and scores every held bound against it', async () => {
    const states: Record<string, TicketState> = {
      'CUST-1': { kind: 'resolved', at: Date.parse('2026-12-23T09:00:00Z') },
      'CUST-2': { kind: 'open' },
    };
    const read: ReadTicket = (key) => {
      asked.push(key);
      return Promise.resolve(states[key] ?? { kind: 'unreadable' });
    };
    const rec = await loadTrackRecord(invoke, read, PARTNER, now);
    expect(asked.sort()).toEqual(['CUST-1', 'CUST-2']);
    expect(rec.results.map((r) => [r.bound.milestoneRef, r.outcome])).toEqual([
      ['c', 'within'], // verified the day the ticket closed: 0 working days
      ['b', 'overdue'], // still open, long past its 10 working days
      ['a', 'within'], // 2 working days of 3
    ]);
    expect(rec).toMatchObject({ within: 2, after: 0, overdue: 1, open: 0, unscored: 0 });
  });

  it('does not score a bound whose ticket read fails, and does not fail the page', async () => {
    const read: ReadTicket = () => Promise.reject(new Error('network'));
    const rec = await loadTrackRecord(invoke, read, PARTNER, now);
    expect(rec).toMatchObject({ within: 0, after: 0, overdue: 0, open: 0, unscored: 3 });
  });

  it('has an empty record, and reads no ticket, before any verified date has arrived', async () => {
    const empty: Invoke = () => Promise.resolve({ items: [], next: null } as never);
    const read: ReadTicket = (key) => {
      asked.push(key);
      return Promise.resolve({ kind: 'open' });
    };
    expect(await loadTrackRecord(empty, read, PARTNER, now)).toEqual({ results: [], within: 0, after: 0, overdue: 0, open: 0, unscored: 0 });
    expect(asked).toEqual([]);
  });
});
