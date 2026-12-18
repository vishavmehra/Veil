// Track record (design-doc §12.4, roadmap P1 item 6): past verified bounds against when the customer's own ticket was
// resolved. Pure arithmetic over numbers the customer already holds; the clock arrives as an argument (P-8).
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
// 2026-12-18 is a Friday; 2026-12-21 the Monday after.
const FRI = at(2026, 12, 18);
const MON = at(2026, 12, 21);

const bound = (days: number, verifiedAt: number, issueKey = 'CUST-7', milestoneRef = 'm1'): HeldBound => ({
  days,
  issueKey,
  milestoneRef,
  verifiedAt,
});
const resolved = (when: number): TicketState => ({ kind: 'resolved', at: when });
const OPEN: TicketState = { kind: 'open' };
const UNREADABLE: TicketState = { kind: 'unreadable' };

describe('workingDaysBetween', () => {
  it('counts Monday to Friday days after the starting day, up to and including the end day', () => {
    expect(workingDaysBetween(FRI, FRI + 3 * 3_600_000)).toBe(0); // same day
    expect(workingDaysBetween(FRI, at(2026, 12, 19))).toBe(0); // Saturday
    expect(workingDaysBetween(FRI, at(2026, 12, 20))).toBe(0); // Sunday
    expect(workingDaysBetween(FRI, MON)).toBe(1);
    expect(workingDaysBetween(MON, at(2026, 12, 25))).toBe(4); // Tuesday to Friday
    expect(workingDaysBetween(FRI, at(2026, 12, 25))).toBe(5); // a full week
    expect(workingDaysBetween(at(2026, 12, 19), MON)).toBe(1); // from a Saturday
  });

  it('is zero when the end is not after the start', () => {
    expect(workingDaysBetween(MON, FRI)).toBe(0);
    expect(workingDaysBetween(FRI, FRI)).toBe(0);
  });

  it('counts ten working days in any two weeks, and never more than the calendar days', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 40_000 * DAY }), fc.integer({ min: 0, max: 400 }), (start, span) => {
        expect(workingDaysBetween(start, start + 14 * DAY)).toBe(10);
        expect(workingDaysBetween(start, start + span * DAY)).toBeLessThanOrEqual(span);
      }),
    );
  });

  it('never decreases as the end moves later', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40_000 * DAY }),
        fc.integer({ min: 0, max: 100 * DAY }),
        fc.integer({ min: 0, max: 100 * DAY }),
        (start, a, b) => {
          const [near, far] = a <= b ? [a, b] : [b, a];
          expect(workingDaysBetween(start, start + near)).toBeLessThanOrEqual(workingDaysBetween(start, start + far));
        },
      ),
    );
  });
});

describe('scoreBound', () => {
  it('is within when the ticket was resolved inside the window, on the last day included', () => {
    expect(scoreBound(bound(3, MON), resolved(at(2026, 12, 24)), MON + 30 * DAY)).toMatchObject({
      outcome: 'within',
      workingDays: 3,
    });
    expect(scoreBound(bound(3, MON), resolved(at(2026, 12, 22)), MON + 30 * DAY).outcome).toBe('within');
  });

  it('is after when the ticket was resolved past the window', () => {
    expect(scoreBound(bound(3, MON), resolved(at(2026, 12, 25)), MON + 30 * DAY)).toMatchObject({
      outcome: 'after',
      workingDays: 4,
    });
  });

  it('is open while the window runs on an unresolved ticket', () => {
    expect(scoreBound(bound(3, MON), OPEN, at(2026, 12, 24, 17))).toMatchObject({ outcome: 'open', workingDays: 3 });
    expect(scoreBound(bound(3, MON), OPEN, MON)).toMatchObject({ outcome: 'open', workingDays: 0 });
  });

  it('is overdue once the window has passed with the ticket still unresolved: resolving it now cannot be within', () => {
    expect(scoreBound(bound(3, MON), OPEN, at(2026, 12, 25))).toMatchObject({ outcome: 'overdue', workingDays: 4 });
  });

  it('is not scored when the ticket cannot be read, was not asked about, or was resolved before the date existed', () => {
    expect(scoreBound(bound(3, MON), UNREADABLE, MON).outcome).toBe('unscored');
    expect(scoreBound(bound(3, MON), undefined, MON).outcome).toBe('unscored');
    expect(scoreBound(bound(3, MON), resolved(FRI), MON + DAY).outcome).toBe('unscored');
    expect(scoreBound(bound(3, MON), UNREADABLE, MON).workingDays).toBeUndefined();
  });

  it('carries the bound it scored, unchanged', () => {
    const b = bound(7, MON, 'CUST-9', 'm9');
    expect(scoreBound(b, OPEN, MON).bound).toEqual(b);
  });
});

describe('trackRecord', () => {
  const now = at(2027, 1, 29);
  const tickets = new Map<string, TicketState>([
    ['CUST-1', resolved(at(2026, 12, 23))], // 2 working days after the first bound
    ['CUST-2', resolved(at(2027, 1, 12))], // 15 working days after the second bound
    ['CUST-3', OPEN],
    ['CUST-4', UNREADABLE],
  ]);

  it('counts each outcome once and lists the newest bound first', () => {
    const rec = trackRecord(
      [
        bound(3, MON, 'CUST-1', 'a'),
        bound(10, MON + DAY, 'CUST-2', 'b'),
        bound(5, MON + 2 * DAY, 'CUST-3', 'c'), // long past, still open
        bound(5, MON + 3 * DAY, 'CUST-4', 'd'),
        bound(5, MON + 4 * DAY, 'CUST-5', 'e'), // no entry in `tickets`
      ],
      tickets,
      now,
    );
    expect(rec).toMatchObject({ within: 1, after: 1, overdue: 1, open: 0, unscored: 2 });
    expect(rec.results.map((r) => r.bound.milestoneRef)).toEqual(['e', 'd', 'c', 'b', 'a']);
  });

  it('scores every bound on its own, so a later slip does not hide an earlier miss', () => {
    // A first date of 3 working days, then a slip to 10 a week later; the ticket closed 8 working days after the first
    // date and 3 after the second. Newest first, so the second date is listed first.
    const rec = trackRecord(
      [bound(3, MON, 'CUST-1'), bound(10, at(2026, 12, 28), 'CUST-1')],
      new Map([['CUST-1', resolved(at(2026, 12, 31))]]),
      now,
    );
    expect(rec.results.map((r) => r.outcome)).toEqual(['within', 'after']);
  });

  it('is empty, with every count zero, when no bound has been received', () => {
    expect(trackRecord([], tickets, now)).toEqual({ results: [], within: 0, after: 0, overdue: 0, open: 0, unscored: 0 });
  });

  it('counts add up to the number of bounds', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({ days: fc.constantFrom(3, 5, 10, 21), offset: fc.integer({ min: 0, max: 60 }), key: fc.constantFrom('CUST-1', 'CUST-2', 'CUST-3', 'CUST-4', 'CUST-9') }),
          { maxLength: 30 },
        ),
        (rows) => {
          const bounds = rows.map((r, i) => bound(r.days, MON + r.offset * DAY, r.key, `m${i}`));
          const rec = trackRecord(bounds, tickets, now);
          expect(rec.within + rec.after + rec.overdue + rec.open + rec.unscored).toBe(bounds.length);
          expect(rec.results).toHaveLength(bounds.length);
        },
      ),
    );
  });
});
