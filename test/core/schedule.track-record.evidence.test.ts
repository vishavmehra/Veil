// P2 evidence-backed completion, scoring half: when the supplier's log records the completion of a milestone and this site
// verified it, that day is the "actual" date for the verified date it answers, instead of the state of the customer's own
// ticket. Same Monday-to-Friday count, same rule for a date before the bound was verified. Pure; `now` is an argument (P-8).
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  scoreBound,
  trackRecord,
  workingDaysBetween,
  type HeldBound,
  type TicketState,
} from '../../packages/core/src/schedule/track-record';

const DAY = 86_400_000;
const at = (y: number, m: number, d: number, h = 9): number => Date.UTC(y, m - 1, d, h);
const MON = at(2026, 12, 21); // a Monday, 09:00
const day = (n: number): number => Date.UTC(2026, 11, 21) + n * DAY; // start of the day n days after that Monday
const NOW = at(2027, 3, 1);

const bound = (days: number, evidenceAt?: number, over: Partial<HeldBound> = {}): HeldBound => ({
  days,
  issueKey: 'CUST-7',
  milestoneRef: 'm1',
  verifiedAt: MON,
  ...(evidenceAt === undefined ? {} : { evidence: { at: evidenceAt } }),
  ...over,
});
const OPEN: TicketState = { kind: 'open' };

describe('a bound with evidence is scored by the supplier-log day', () => {
  it('is within when the logged day is inside the window, counting weekdays from the day it was verified', () => {
    const r = scoreBound(bound(3, day(2)), undefined, NOW); // Wednesday
    expect(r).toMatchObject({ outcome: 'within', workingDays: 2, evidence: { at: day(2) } });
  });

  it('is after when the logged day is past the window', () => {
    const r = scoreBound(bound(3, day(11)), undefined, NOW);
    expect(r).toMatchObject({ outcome: 'after', workingDays: 9 }); // Tue to Fri, then Mon to Fri of the next week
    expect(r.evidence).toEqual({ at: day(11) });
  });

  it('is within, in zero working days, when the log says the same day the date was verified', () => {
    expect(scoreBound(bound(3, day(0)), undefined, NOW)).toMatchObject({ outcome: 'within', workingDays: 0 });
  });

  it('is not compared when the logged day is before the day the date was verified', () => {
    const r = scoreBound(bound(3, day(-1)), undefined, NOW);
    expect(r.outcome).toBe('unscored');
    expect(r.workingDays).toBeUndefined();
    expect(r.evidence).toEqual({ at: day(-1) });
  });

  it('counts a Saturday or Sunday day as no extra working day, like every other count here', () => {
    const r = scoreBound(bound(3, day(6)), undefined, NOW); // Sunday after
    expect(r.workingDays).toBe(workingDaysBetween(MON, day(6)));
    expect(r.workingDays).toBe(4);
  });

  it('takes the place of the ticket: an open, unreadable or late ticket changes nothing', () => {
    const tickets: (TicketState | undefined)[] = [
      OPEN,
      { kind: 'unreadable' },
      { kind: 'resolved', at: day(40) },
      { kind: 'resolved', at: day(-30) },
      undefined,
    ];
    for (const t of tickets) expect(scoreBound(bound(3, day(2)), t, NOW), JSON.stringify(t)).toMatchObject({ outcome: 'within', workingDays: 2 });
  });

  it('is still decided even when the window is long past and the ticket is open (not overdue)', () => {
    expect(scoreBound(bound(3, day(2)), OPEN, at(2030, 1, 1)).outcome).toBe('within');
  });

  it('the outcome is exactly "within" when the working days are at most the bound (property)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), fc.constantFrom(3, 5, 7, 10, 14, 21, 28, 42, 56), (offset, days) => {
        const r = scoreBound(bound(days, day(offset)), undefined, NOW);
        expect(r.outcome).toBe(workingDaysBetween(MON, day(offset)) <= days ? 'within' : 'after');
      }),
    );
  });
});

describe('without evidence nothing changes', () => {
  it('a bound with no evidence is scored by its ticket and carries no evidence field', () => {
    const r = scoreBound(bound(3), { kind: 'resolved', at: day(2) }, NOW);
    expect(r.outcome).toBe('within');
    expect('evidence' in r).toBe(false);
    expect(scoreBound(bound(3), OPEN, day(1)).outcome).toBe('open');
  });
});

describe('trackRecord with some bounds backed by the log', () => {
  const tickets = new Map<string, TicketState>([['CUST-7', OPEN]]);

  it('scores each bound on its own: a log-backed one and a ticket-only one in the same record', () => {
    const rec = trackRecord(
      [bound(3, day(2), { milestoneRef: 'a', verifiedAt: MON }), bound(3, undefined, { milestoneRef: 'b', verifiedAt: MON + DAY })],
      tickets,
      day(1) + 3_600_000,
    );
    const byRef = new Map(rec.results.map((r) => [r.bound.milestoneRef, r]));
    expect(byRef.get('a')).toMatchObject({ outcome: 'within', evidence: { at: day(2) } });
    expect(byRef.get('b')?.outcome).toBe('open');
    expect(byRef.get('b')?.evidence).toBeUndefined();
    expect(rec.within).toBe(1);
    expect(rec.open).toBe(1);
  });

  it('an earlier bound is judged by its own verification time even though the completion is shared', () => {
    const rec = trackRecord(
      [bound(3, day(9), { milestoneRef: 'm', verifiedAt: MON }), bound(10, day(9), { milestoneRef: 'm', verifiedAt: day(8) + 3_600_000 })],
      tickets,
      NOW,
    );
    expect(rec.results.map((r) => r.outcome)).toEqual(['within', 'after']); // newest first
  });
});
