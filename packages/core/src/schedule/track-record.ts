// Track record (design-doc §12.4, roadmap P1 item 6): how past verified bounds compare with when the customer's own
// linked ticket was resolved. Both inputs are things the customer already holds: the bounds this site verified (the
// Inspector's proof rows) and the ticket's own state in Jira. Nothing here crosses between companies.
//
// What it says, exactly: "the linked ticket was resolved within the working days a verified date named". It does not
// say a plan was kept or a delivery was promised. A bound is "a feasible plan existed" (§12.1, §12.5), and the ticket
// is the customer's own, closed by the customer's own people.
//
// Pure: times arrive as epoch milliseconds, and `now` is an argument (P-8), so the same inputs give the same record.

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const WORK_DAYS_PER_WEEK = 5;
const EPOCH_DAY_OF_WEEK = 4; // 1970-01-01 was a Thursday; 0 = Sunday

/**
 * The day the supplier's log records the milestone as completed (epoch ms, start of a UTC day), once this site verified the
 * notice against a head it pinned. P2 evidence-backed completion: it says what the supplier recorded, not that the work
 * was done or delivered.
 */
export interface Evidence {
  at: number;
}

/** One verified bound this site holds: "within `days` working days", verified at `verifiedAt` (epoch ms). */
export interface HeldBound {
  days: number;
  /** The customer's own issue the bound was asked for. */
  issueKey: string;
  milestoneRef: string;
  verifiedAt: number;
  /** Present only when a verified completion notice exists for this milestone. It then replaces the ticket as the "actual". */
  evidence?: Evidence;
}

/** What the customer's own ticket shows now. `unreadable`: not found, not visible to this user, or the read failed. */
export type TicketState = { kind: 'resolved'; at: number } | { kind: 'open' } | { kind: 'unreadable' };

/**
 * `within`   resolved inside the window, last day included.
 * `after`    resolved past the window.
 * `overdue`  still unresolved with the window over, so resolving it now can no longer be within.
 * `open`     unresolved and the window is still running.
 * `unscored` not comparable: the ticket could not be read, or it was resolved before the date was verified.
 */
export type BoundOutcome = 'within' | 'after' | 'overdue' | 'open' | 'unscored';

export interface BoundResult {
  bound: HeldBound;
  outcome: BoundOutcome;
  /** Working days from the verification to the resolution (or to `now` while open). Undefined when unscored. */
  workingDays: number | undefined;
  /** Present only when the outcome was taken from the supplier's log instead of the ticket. */
  evidence?: Evidence;
}

export interface TrackRecord {
  /** Newest verified date first. */
  results: BoundResult[];
  within: number;
  after: number;
  overdue: number;
  open: number;
  unscored: number;
}

const dayOf = (ms: number): number => Math.floor(ms / DAY_MS);
const isWeekday = (day: number): boolean => {
  const dow = (((day + EPOCH_DAY_OF_WEEK) % WEEK_DAYS) + WEEK_DAYS) % WEEK_DAYS;
  return dow >= 1 && dow <= WORK_DAYS_PER_WEEK;
};

/**
 * Monday to Friday days that begin after the day of `from` and end on or before the day of `to` (UTC calendar days;
 * no holidays and no site calendar). The day a date is verified is day 0, so "within 3" verified on a Monday runs to
 * the end of Thursday. Zero when `to` is not after `from`.
 */
export function workingDaysBetween(from: number, to: number): number {
  const first = dayOf(from);
  const span = dayOf(to) - first;
  if (span <= 0) return 0;
  const rest = span % WEEK_DAYS;
  let count = (span - rest) / WEEK_DAYS * WORK_DAYS_PER_WEEK;
  for (let day = first + span - rest + 1; day <= first + span; day++) if (isWeekday(day)) count++;
  return count;
}

/**
 * A bound that has evidence is decided by it, whatever the ticket says. Both sides are whole days (the log names a UTC day), so a
 * completion on the day the date was verified is zero working days and within; an earlier day cannot be compared.
 */
function scoreEvidence(bound: HeldBound, evidence: Evidence): BoundResult {
  if (dayOf(evidence.at) < dayOf(bound.verifiedAt)) return { bound, outcome: 'unscored', workingDays: undefined, evidence };
  const took = workingDaysBetween(bound.verifiedAt, evidence.at);
  return { bound, outcome: took <= bound.days ? 'within' : 'after', workingDays: took, evidence };
}

/**
 * One bound against the state of its ticket, or against the supplier's log when `bound.evidence` exists. `ticket` undefined
 * means the ticket was not looked at.
 */
export function scoreBound(bound: HeldBound, ticket: TicketState | undefined, now: number): BoundResult {
  if (bound.evidence !== undefined) return scoreEvidence(bound, bound.evidence);
  if (ticket === undefined || ticket.kind === 'unreadable') return { bound, outcome: 'unscored', workingDays: undefined };
  if (ticket.kind === 'open') {
    const elapsed = workingDaysBetween(bound.verifiedAt, now);
    return { bound, outcome: elapsed > bound.days ? 'overdue' : 'open', workingDays: elapsed };
  }
  if (ticket.at < bound.verifiedAt) return { bound, outcome: 'unscored', workingDays: undefined };
  const took = workingDaysBetween(bound.verifiedAt, ticket.at);
  return { bound, outcome: took <= bound.days ? 'within' : 'after', workingDays: took };
}

/**
 * Every held bound scored on its own, so a later change of date does not hide an earlier miss. `tickets` is keyed by
 * issue key; a key with no entry is not scored.
 */
export function trackRecord(
  bounds: readonly HeldBound[],
  tickets: ReadonlyMap<string, TicketState>,
  now: number,
): TrackRecord {
  const results = bounds
    .map((b) => scoreBound(b, tickets.get(b.issueKey), now))
    .sort((a, b) => b.bound.verifiedAt - a.bound.verifiedAt);
  const count = (outcome: BoundOutcome): number => results.filter((r) => r.outcome === outcome).length;
  return {
    results,
    within: count('within'),
    after: count('after'),
    overdue: count('overdue'),
    open: count('open'),
    unscored: count('unscored'),
  };
}
