// P2 evidence-backed completion, the customer's and the supplier's screens (docs/plans/p2-evidence-completion.md). A completion
// row in the timeline (the resolver table is closed, D-40) becomes the "actual" date of the verified dates it follows, so the
// track record reads "the supplier's log records completion on D" instead of the ticket's state. Wording claims no more than
// the supplier's log records (I-7, design-doc §22).
import { describe, expect, it } from 'vitest';
import { trackRecord, COMPLETION_WINDOW_DAYS } from '@veil/core';
import type { Crossing, CrossingPage, SentBound, TicketState } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { sentCompletionLine, receivedCompletionLine } from '../../static/shared/completion-text';
import { COPY } from '../../static/shared/copy';
import { formatTime } from '../../static/shared/format';
import { receivedBounds } from '../../static/shared/received-bounds';
import { heldBounds, loadTrackRecord, type ReadTicket } from '../../static/shared/track-record';
import { trackNotes, trackRowText, trackSummaryText } from '../../static/shared/track-record-text';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const MON = '2026-12-21T09:00:00Z'; // a Monday
const NOW = Date.parse('2027-03-01T09:00:00Z');

const proof = (n: number, days: number, milestoneRef: string, issueKey: string, at = MON): Crossing => ({
  n,
  at,
  kind: 'proof',
  ref: `p${n}`,
  costBits: 4,
  verifiedBound: { days, issueKey, milestoneRef },
});
const completion = (n: number, milestoneRef: string, day: string, issueKey = 'CUST-7', at = '2026-12-30T09:00:00Z'): Crossing => ({
  n,
  at,
  kind: 'completion',
  ref: `c${n}`,
  costBits: 7,
  verifiedCompletion: { issueKey, milestoneRef, day, seq: n, headSize: n + 1 },
});
const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);

describe('heldBounds takes the completion that follows each verified date', () => {
  it('attaches the day of the first completion row after it, for the same milestone', () => {
    const rows = heldBounds([proof(0, 5, 'm1', 'CUST-7'), proof(1, 7, 'm1', 'CUST-7', '2026-12-23T09:00:00Z'), completion(2, 'm1', '2026-12-28')]);
    expect(rows.map((b) => b.evidence)).toEqual([{ at: dayMs('2026-12-28') }, { at: dayMs('2026-12-28') }]);
  });

  it('a date verified after a completion is not given that completion: it waits for its own', () => {
    const rows = heldBounds([
      proof(0, 5, 'm1', 'CUST-7'),
      completion(1, 'm1', '2026-12-24'),
      proof(2, 5, 'm1', 'CUST-7', '2026-12-28T09:00:00Z'),
      completion(3, 'm1', '2027-01-06'),
      proof(4, 5, 'm1', 'CUST-7', '2027-01-08T09:00:00Z'),
    ]);
    expect(rows.map((b) => b.evidence?.at)).toEqual([dayMs('2026-12-24'), dayMs('2027-01-06'), undefined]);
  });

  it('ignores another milestone, a completion row without a verified day, and the rows of proofs this site sent', () => {
    const sentSide: Crossing = { n: 1, at: MON, kind: 'completion', ref: 'out', costBits: 7 };
    const rows = heldBounds([proof(0, 5, 'm1', 'CUST-7'), sentSide, completion(2, 'm2', '2026-12-28', 'CUST-9')]);
    expect(rows).toEqual([{ days: 5, issueKey: 'CUST-7', milestoneRef: 'm1', verifiedAt: Date.parse(MON) }]); // no evidence key at all
  });

  it('keeps bounds without any completion exactly as they were', () => {
    const [b] = heldBounds([proof(0, 5, 'm1', 'CUST-7')]);
    expect(b).toBeDefined();
    expect('evidence' in (b ?? {})).toBe(false);
  });
});

describe('loadTrackRecord with completions', () => {
  const timeline: Crossing[] = [
    proof(0, 5, 'm1', 'CUST-1'),
    proof(1, 5, 'm2', 'CUST-2'),
    completion(2, 'm1', '2026-12-23', 'CUST-1'),
  ];
  const invoke: Invoke = () => Promise.resolve({ items: timeline, next: null } as CrossingPage as never);

  it('reads no ticket for a date the log backs, and scores it from the log; other dates are read as before', async () => {
    const asked: string[] = [];
    const read: ReadTicket = (key) => {
      asked.push(key);
      return Promise.resolve<TicketState>({ kind: 'open' });
    };
    const rec = await loadTrackRecord(invoke, read, PARTNER, NOW);
    expect(asked).toEqual(['CUST-2']);
    const byRef = new Map(rec.results.map((r) => [r.bound.milestoneRef, r]));
    expect(byRef.get('m1')).toMatchObject({ outcome: 'within', workingDays: 2, evidence: { at: dayMs('2026-12-23') } });
    expect(byRef.get('m2')?.outcome).toBe('overdue');
  });

  it('a ticket that cannot be read does not touch a backed date', async () => {
    const read: ReadTicket = () => Promise.reject(new Error('network'));
    const rec = await loadTrackRecord(invoke, read, PARTNER, NOW);
    expect(rec).toMatchObject({ within: 1, unscored: 1 });
  });
});

describe('the sentences', () => {
  const when = formatTime(new Date(MON).toISOString());
  const bound = (days: number, evidenceDay: string) => ({ days, issueKey: 'CUST-7', milestoneRef: 'm1', verifiedAt: Date.parse(MON), evidence: { at: dayMs(evidenceDay) } });
  const rowFor = (days: number, evidenceDay: string): string => {
    const first = trackRecord([bound(days, evidenceDay)], new Map(), NOW).results[0];
    if (first === undefined) throw new Error('no result');
    return trackRowText(first);
  };

  it('says what the log records, with the day, and how many working days it took', () => {
    expect(rowFor(5, '2026-12-23')).toBe(
      `CUST-7: verified date of 5 working days (${when}). The supplier's log records completion on 2026-12-23, after 2 working days.`,
    );
    expect(rowFor(3, '2027-01-14')).toBe(
      `CUST-7: verified date of 3 working days (${when}). The supplier's log records completion on 2027-01-14, after 18 working days, later than the date.`,
    );
  });

  it('says a day before the date was verified was not compared', () => {
    expect(rowFor(3, '2026-12-19')).toBe(
      `CUST-7: verified date of 3 working days (${when}). The supplier's log records completion on 2026-12-19, before this date was verified. Not compared.`,
    );
  });

  it('counts the log-backed dates on their own line and keeps the ticket counts to the tickets', () => {
    const ticket: TicketState = { kind: 'resolved', at: Date.parse('2026-12-23T09:00:00Z') };
    const rec = trackRecord(
      [
        bound(5, '2026-12-23'),
        bound(3, '2027-01-14'),
        { days: 5, issueKey: 'CUST-2', milestoneRef: 'm2', verifiedAt: Date.parse(MON) },
      ],
      new Map([['CUST-2', ticket]]),
      NOW,
    );
    expect(trackSummaryText(rec)).toBe(
      "Dates that have ended: 1. Your ticket was resolved within the date: 1. Completion dates recorded in the supplier's log: 2. Recorded within the verified date: 1.",
    );
  });

  it('with only backed dates there is no "no date has run its course" line', () => {
    const rec = trackRecord([bound(5, '2026-12-23')], new Map(), NOW);
    expect(trackSummaryText(rec)).toBe("Completion dates recorded in the supplier's log: 1. Recorded within the verified date: 1.");
  });

  it('adds the note about the log only when a row uses it', () => {
    const plain = trackRecord([{ days: 5, issueKey: 'CUST-2', milestoneRef: 'm2', verifiedAt: Date.parse(MON) }], new Map(), NOW);
    expect(trackNotes(plain)).toEqual([COPY['tx.track.note']]);
    const backed = trackRecord([bound(5, '2026-12-23')], new Map(), NOW);
    expect(trackNotes(backed)).toEqual([COPY['tx.track.note'], COPY['tx.track.note.backed']]);
  });
});

describe('the Schedule tab lines', () => {
  it('a received date shows the day the supplier\'s log records, only when a completion followed it', () => {
    const [plain] = receivedBounds([proof(0, 5, 'm1', 'CUST-7')]);
    expect(plain).toBeDefined();
    expect('completion' in (plain ?? {})).toBe(false);
    expect(plain === undefined ? undefined : receivedCompletionLine(plain)).toBeUndefined();

    const [done] = receivedBounds([proof(0, 5, 'm1', 'CUST-7'), completion(1, 'm1', '2026-12-23')]);
    expect(done?.completion).toEqual({ day: '2026-12-23' });
    expect(done === undefined ? undefined : receivedCompletionLine(done)).toBe("The supplier's log records completion on 2026-12-23.");
  });

  it('a date re-verified after a completion is not shown as completed', () => {
    const [b] = receivedBounds([proof(0, 5, 'm1', 'CUST-7'), completion(1, 'm1', '2026-12-23'), proof(2, 7, 'm1', 'CUST-7', '2027-01-05T09:00:00Z')]);
    expect(b?.days).toBe(7);
    expect(b?.completion).toBeUndefined();
  });

  it('the supplier sees what became of the notice, in each state', () => {
    const base: SentBound = { partner: PARTNER, milestone: 'SUP-3', snapshotId: 's', days: 5, sentAt: MON };
    expect(sentCompletionLine(base, 'Acme')).toBeUndefined();
    expect(sentCompletionLine({ ...base, completion: { day: '2026-12-23', state: 'sent' } }, 'Acme')).toBe('Your log records completion on 2026-12-23. Acme was told.');
    expect(sentCompletionLine({ ...base, completion: { day: '2026-12-23', state: 'waiting' } }, 'Acme')).toContain('Not sent yet: the budget for this ticket is too small');
    expect(sentCompletionLine({ ...base, completion: { day: '2026-12-23', state: 'late' } }, 'Acme')).toContain(`outside the ${COMPLETION_WINDOW_DAYS} days`);
  });
});

describe('copy of the completion record', () => {
  const ids = (Object.keys(COPY) as (keyof typeof COPY)[]).filter(
    (id) => id.startsWith('tx.completion.') || id === 'tx.bound.completed' || id === 'tx.insp.row.completion' || /^tx\.track\..*backed/.test(id),
  );

  it('has a string for every sentence this feature shows', () => {
    expect(ids.length).toBeGreaterThanOrEqual(10);
  });

  it('never says proof, delivery, on time, kept or a score; "guarantee" only as "not a delivery guarantee"', () => {
    for (const id of ids) {
      const text = COPY[id];
      expect(text, id).not.toMatch(/on[- ]time|promis|reliab|trust|score|rating|kept|broken|proof|proved|proves|tamper|zero leakage|100%/i);
      expect(text.replace(/not a delivery guarantee/gi, ''), id).not.toMatch(/deliver|guarantee/i);
      expect(text, id).not.toMatch(/circuit|witness|merkle|zero-knowledge|snark|groth/i);
    }
  });

  it('keeps the limit with the comment the customer reads on its own issue', () => {
    expect(COPY['tx.completion.comment']).toContain('not a delivery guarantee');
    expect(COPY['tx.completion.comment']).toContain('It cannot show they were accurate.');
    expect(COPY['tx.completion.comment']).toContain("the supplier's log records");
  });
});
