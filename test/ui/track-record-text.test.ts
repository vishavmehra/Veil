// The track record's sentences: what they say for each outcome, and that none of them claims more than a verified date
// shows (I-7, design-doc §12.5, §22 rule 4).
import { describe, expect, it } from 'vitest';
import { trackRecord } from '@veil/core';
import type { HeldBound, TicketState } from '@veil/core';
import { COPY } from '../../static/shared/copy';
import { formatTime } from '../../static/shared/format';
import { trackRowText, trackSummaryText } from '../../static/shared/track-record-text';

const MON = Date.parse('2026-12-21T09:00:00Z');
const NOW = Date.parse('2027-01-29T09:00:00Z');
const day = (n: number): number => MON + n * 86_400_000;
const when = formatTime(new Date(MON).toISOString());

const held = (days: number, issueKey: string, verifiedAt = MON): HeldBound => ({ days, issueKey, milestoneRef: issueKey, verifiedAt });
const tickets = new Map<string, TicketState>([
  ['IN-1', { kind: 'resolved', at: day(2) }],
  ['LATE-1', { kind: 'resolved', at: day(20) }],
  ['OPEN-1', { kind: 'open' }],
  ['GONE-1', { kind: 'unreadable' }],
]);
const rowFor = (b: HeldBound, now = NOW): string => {
  const first = trackRecord([b], tickets, now).results[0];
  if (first === undefined) throw new Error('no result');
  return trackRowText(first);
};

describe('trackRowText', () => {
  it('says how many working days the ticket took, against the date, for a resolved ticket', () => {
    expect(rowFor(held(3, 'IN-1'))).toBe(`IN-1: verified date of 3 working days (${when}). Resolved after 2 working days.`);
    expect(rowFor(held(5, 'LATE-1'))).toBe(
      `LATE-1: verified date of 5 working days (${when}). Resolved after 14 working days, later than the date.`,
    );
  });

  it('uses the singular for one working day', () => {
    expect(rowFor(held(3, 'IN-1', day(1)))).toContain('Resolved after 1 working day.');
  });

  it('says a ticket is still open, with the days so far once the date has passed', () => {
    expect(rowFor(held(3, 'OPEN-1'), day(1))).toBe(`OPEN-1: verified date of 3 working days (${when}). Still open.`);
    expect(rowFor(held(3, 'OPEN-1'))).toContain('Still open after 29 working days.');
  });

  it('says a date was not compared when its ticket could not be read', () => {
    expect(rowFor(held(3, 'GONE-1'))).toBe(`GONE-1: verified date of 3 working days (${when}). Not compared.`);
  });
});

describe('trackSummaryText', () => {
  it('counts the dates that have ended and how many of them the ticket met', () => {
    const rec = trackRecord([held(3, 'IN-1'), held(5, 'LATE-1'), held(3, 'OPEN-1')], tickets, NOW);
    expect(trackSummaryText(rec)).toBe('Dates that have ended: 3. Your ticket was resolved within the date: 1.');
  });

  it('adds the dates still running and the dates not compared, only when there are some', () => {
    const rec = trackRecord([held(3, 'IN-1'), held(10, 'OPEN-1', day(33)), held(3, 'GONE-1')], tickets, NOW);
    expect(trackSummaryText(rec)).toBe(
      'Dates that have ended: 1. Your ticket was resolved within the date: 1. Still running: 1. Not compared: 1.',
    );
  });

  it('says so when no date has run its course', () => {
    expect(trackSummaryText(trackRecord([held(10, 'OPEN-1', day(33))], tickets, NOW))).toBe('No verified date has run its course yet. Still running: 1.');
  });
});

describe('track record copy', () => {
  const ids = Object.keys(COPY).filter((id) => id.startsWith('tx.track.')) as (keyof typeof COPY)[];

  it('has strings for every outcome and for having no history yet', () => {
    expect(ids).toEqual(expect.arrayContaining(['tx.track.none', 'tx.track.none.ended', 'tx.track.row.within', 'tx.track.row.late', 'tx.track.row.overdue', 'tx.track.row.open', 'tx.track.row.unscored']));
  });

  it('never calls a date kept, promised or delivered, and never rates the partner', () => {
    for (const id of ids) {
      expect(COPY[id], id).not.toMatch(/on[- ]time|deliver(ed|y)(?! guarantee)|promis|reliab|trust|score|rating|kept|broken/i);
    }
  });

  it('keeps the limit beside the numbers', () => {
    expect(COPY['tx.track.note']).toContain('not a delivery guarantee');
    expect(COPY['tx.track.note']).toContain('Monday to Friday');
  });
});
