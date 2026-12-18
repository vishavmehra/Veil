// The customer's list of verified dates (flow.md §6): the bounds this site verified, read from the Inspector timeline
// because the resolver table is closed (D-40). Newest per milestone, so a later date replaces an earlier one.
import { HEARTBEAT_MS, INSPECTOR_PAGE_SIZE, INSPECTOR_READ_MAX_PAGES, type BoundCircuit, type Crossing, type CrossingPage, type OrgId } from '@veil/core';
import type { Invoke } from './bridge';
import { t } from './copy';
import { partnerLabel } from './format';

export interface ReceivedBound {
  days: number;
  issueKey: string;
  milestoneRef: string;
  /** ISO time the bound was verified here. */
  at: string;
  /** Position in the partner's timeline; later is newer. */
  n: number;
  /** Two hops: the date also includes a sub-supplier's, known here only by the id of its key. */
  upstream?: { days: number; org: string };
  /** P2: the UTC day (YYYY-MM-DD) the supplier's log records for this milestone, from a completion row after this date. */
  completion?: { day: string };
  /** P1 item 3: which statement the date makes. Absent on rows from before it was recorded, which were all 'parallel'. */
  circuit?: BoundCircuit;
}

/** The timeline is longer than a reader will take. Never a list from part of it: the oldest rows would show a stale date as current. */
export class TimelineTooLong extends Error {
  constructor() {
    super(t('tx.timeline.toolong', { n: INSPECTOR_READ_MAX_PAGES * INSPECTOR_PAGE_SIZE }));
    this.name = 'TimelineTooLong';
  }
}

/**
 * Every row of one partner's timeline, oldest first. Security follow-up RV-07: it reads to the last page (it used to stop
 * after 20, which hid every date newer than row 1,000). Past INSPECTOR_READ_MAX_PAGES it throws `TimelineTooLong`.
 * ponytail: each page call lists the whole timeline on the backend (SEC-07), so a long one is slow; the scalable fix is a
 * newest-per-milestone field in `partner.list` (proposed in the security review, RV-07).
 */
export async function loadCrossings(invoke: Invoke, partner: OrgId): Promise<Crossing[]> {
  const all: Crossing[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < INSPECTOR_READ_MAX_PAGES; page++) {
    const res: CrossingPage = await invoke('inspector.timeline', { partner, cursor });
    all.push(...res.items);
    if (res.next === null) return all;
    cursor = res.next;
  }
  throw new TimelineTooLong();
}

/** The newest row that carries a verified bound, per milestone. */
function newestVerified(crossings: readonly Crossing[]): Map<string, Crossing> {
  const latest = new Map<string, Crossing>();
  for (const c of crossings) {
    const v = c.verifiedBound;
    if (c.kind !== 'proof' || v === undefined) continue;
    const seen = latest.get(v.milestoneRef);
    if (seen === undefined || c.n > seen.n) latest.set(v.milestoneRef, c);
  }
  return latest;
}

/** Newest verified bound per milestone, newest first. */
export function receivedBounds(crossings: readonly Crossing[]): ReceivedBound[] {
  // P2: a completion counts for the date only if it came after it: a date verified again after a reopening starts over.
  const done = new Map<string, { n: number; day: string }>();
  for (const c of crossings) {
    const d = c.verifiedCompletion;
    if (c.kind !== 'completion' || d === undefined) continue;
    const seen = done.get(d.milestoneRef);
    if (seen === undefined || c.n > seen.n) done.set(d.milestoneRef, { n: c.n, day: d.day });
  }
  const out: ReceivedBound[] = [];
  for (const c of newestVerified(crossings).values()) {
    const v = c.verifiedBound;
    if (v === undefined) continue;
    const d = done.get(v.milestoneRef);
    out.push({
      days: v.days,
      issueKey: v.issueKey,
      milestoneRef: v.milestoneRef,
      at: c.at,
      n: c.n,
      ...(c.upstream === undefined ? {} : { upstream: c.upstream }),
      ...(d !== undefined && d.n > c.n ? { completion: { day: d.day } } : {}),
      ...(v.circuit === undefined ? {} : { circuit: v.circuit }),
    });
  }
  return out.sort((a, b) => b.n - a.n);
}

/**
 * What a verified date assumes and what it does not show, one sentence per entry (P1 item 3, I-7). Chosen by the circuit the
 * date's proof was made for, never by what this site proves with: a partner on an earlier version sends parallel dates.
 */
export function boundStatement(circuit: BoundCircuit): string[] {
  switch (circuit) {
    case 'parallel':
      return [t('tx.bound.parallel')];
    case 'staffed':
      return [t('tx.bound.staffed'), t('tx.bound.staffed.not')];
    default: {
      const unreachable: never = circuit;
      return [String(unreachable)];
    }
  }
}

/**
 * The id of the proof behind each listed date (the row's `ref`), by milestone: what `schedule.exportDate` is asked for. Kept
 * apart from `ReceivedBound` so the list's own shape does not change.
 */
export function receivedProofIds(crossings: readonly Crossing[]): Map<string, string> {
  return new Map([...newestVerified(crossings)].map(([milestone, c]) => [milestone, c.ref]));
}

/**
 * A verified date older than one check period. The supplier sends nothing when its step is unchanged (flow §6.1), so the
 * customer cannot tell "still the same" from "not refreshed yet"; after one period the screen says only that.
 */
export const isOverdue = (verifiedAt: string, nowMs: number): boolean => {
  const at = Date.parse(verifiedAt);
  return Number.isFinite(at) && nowMs - at > HEARTBEAT_MS;
};

/**
 * Two hops: the lines under a date that includes a sub-supplier's. The sub-supplier is shown by a short form of its key and
 * nothing else (this site is not connected to it, and the supplier vouches for who it is), and the last line says what Veil
 * cannot check. Empty for a date without one.
 */
export function upstreamLines(b: ReceivedBound, partner: string): string[] {
  if (b.upstream === undefined) return [];
  return [
    t('tx.bound.upstream', { u: b.upstream.days }),
    t('tx.bound.upstream.who', { key: partnerLabel(b.upstream.org), partner }),
    t('tx.bound.upstream.limit', { partner }),
  ];
}
