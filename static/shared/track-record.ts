// The track record on the customer's Partners page (design-doc §12.4, roadmap P1 item 6). Everything it uses is already
// on this site: the verified bounds in the partner's Inspector timeline (the resolver table is closed, D-40) and the
// customer's own tickets, read as the signed-in user (`ticket-read.ts`). The comparison is the pure core function.
// Nothing here sends anything to anyone, and nothing from a partner is read beyond the bounds already verified.
import { trackRecord } from '@veil/core';
import type { Crossing, HeldBound, OrgId, TicketState, TrackRecord } from '@veil/core';
import type { Invoke } from './bridge';
import { loadCrossings } from './received-bounds';

/** Reads one of the customer's own tickets. Never throws: a ticket that cannot be read is `unreadable`. */
export type ReadTicket = (issueKey: string) => Promise<TicketState>;

const MAX_TICKETS = 50; // the newest tickets only; older bounds are listed as not compared

/**
 * Every verified bound in a timeline, in timeline order (oldest first). Proofs this site sent carry no bound.
 * P2: a bound also carries `evidence` when a completion this site verified (`verifiedCompletion`, set only on the receiving
 * site) follows it in the timeline for the same milestone: the first such row after it, so a date re-verified after a
 * reopening waits for its own completion instead of taking an earlier one.
 */
export function heldBounds(crossings: readonly Crossing[]): HeldBound[] {
  const rows: { bound: HeldBound; n: number }[] = [];
  const done: { n: number; milestoneRef: string; at: number }[] = [];
  for (const c of crossings) {
    const v = c.verifiedBound;
    const verifiedAt = Date.parse(c.at);
    if (c.kind === 'proof' && v !== undefined && !Number.isNaN(verifiedAt)) {
      rows.push({ bound: { days: v.days, issueKey: v.issueKey, milestoneRef: v.milestoneRef, verifiedAt }, n: c.n });
    }
    const d = c.verifiedCompletion;
    const day = d === undefined ? Number.NaN : Date.parse(`${d.day}T00:00:00Z`);
    if (c.kind === 'completion' && d !== undefined && !Number.isNaN(day)) done.push({ n: c.n, milestoneRef: d.milestoneRef, at: day });
  }
  return rows.map(({ bound, n }) => {
    const next = done.filter((d) => d.milestoneRef === bound.milestoneRef && d.n > n).sort((a, b) => a.n - b.n)[0];
    return next === undefined ? bound : { ...bound, evidence: { at: next.at } };
  });
}

/** Jira writes offsets as `+0000`; `Date.parse` is only specified for `+00:00`. */
const parseJiraTime = (s: string): number => Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));

/**
 * A ticket's state from the body of `GET /rest/api/3/issue/{key}?fields=resolutiondate`. `resolutiondate` is null
 * while the ticket is unresolved. A body without the field (no permission, other shape) is unreadable, not open.
 */
export function ticketFromIssue(body: unknown): TicketState {
  const fields = typeof body === 'object' && body !== null ? (body as { fields?: unknown }).fields : undefined;
  if (typeof fields !== 'object' || fields === null || !('resolutiondate' in fields)) return { kind: 'unreadable' };
  const raw = (fields as { resolutiondate: unknown }).resolutiondate;
  if (raw === null) return { kind: 'open' };
  const at = typeof raw === 'string' ? parseJiraTime(raw) : Number.NaN;
  return Number.isNaN(at) ? { kind: 'unreadable' } : { kind: 'resolved', at };
}

/**
 * One partner's record: its verified bounds against the state of the customer's own tickets, as of `now`.
 * ponytail: tickets are re-read on every load; cache resolved ones if the Jira call count ever matters.
 */
export async function loadTrackRecord(
  invoke: Invoke,
  readTicket: ReadTicket,
  partner: OrgId,
  now: number,
): Promise<TrackRecord> {
  const bounds = heldBounds(await loadCrossings(invoke, partner));
  // A date the supplier's log backs is scored from the log: its ticket is not read (and a failed read cannot touch it).
  const keys = [...new Set(bounds.filter((b) => b.evidence === undefined).map((b) => b.issueKey))].slice(-MAX_TICKETS);
  const states = await Promise.all(
    keys.map(async (k): Promise<TicketState> => {
      try {
        return await readTicket(k);
      } catch {
        return { kind: 'unreadable' };
      }
    }),
  );
  return trackRecord(bounds, new Map(keys.map((k, i) => [k, states[i] ?? { kind: 'unreadable' }])), now);
}
