// The daily check of every bound this site has sent (design-doc B6, flow §6.1, roadmap P1 #1). It runs inside the hourly
// scheduled trigger and acts on a bound only once per `HEARTBEAT_MS`.
//
// It cannot prove: the proving key and the plan's salt are used only in the supplier's browser (D-31, D-46), and the
// design keeps it that way (architecture §4: this trigger must never run a re-proof). What it can do is read the plan
// behind a sent bound again and say whether the ladder step is still the one that was sent. If it is, nothing happens and
// nothing is sent (design-doc §12.3, "sent only when the ladder value changes"). If it is not, the bound is marked
// "refresh due" and the supplier is told once, on its own milestone issue. The supplier's browser does the rest the next
// time Veil is open (`static/shared/schedule-flow.ts`), and the customer's site verifies that proof like any other.
//
// Nothing here crosses to a partner, so there is no ledger entry and no Inspector row (I-3): a crossing is the proof,
// and the proof's own path writes both. Jira is read as the app: a trigger has no user (SEC-05).
import { BOUND_CIRCUIT, HEARTBEAT_MS, LADDER_DAYS, boundPlan, buildGraph, pickBound } from '@veil/core';
import type { Deps } from '../deps';
import { completeSent } from '../resolvers/completion';
import { collectIssues, listBoundRequestsIn, saveBoundRequestIn, withoutStale } from '../resolvers/schedule';
import { listPartners } from '../state/partners';
import { upstreamDays, upstreamView } from '../state/upstream';
import { refreshDueNote } from '../text';

/**
 * The ladder step the plan behind `milestone` fits under now, read from Jira as it is. `undefined` when no step can be
 * proven: the plan is beyond the top step, or has a loop. Throws when Jira cannot be read, which is not a finding.
 */
async function stepToday(deps: Deps, milestone: string): Promise<number | undefined> {
  // Two hops: a task that waits on a sub-supplier takes its date. One that is out of date leaves no step to vouch for, so the
  // sent date is marked "refresh due" and the supplier asks for a new one, as `schedule.snapshot` will tell it to.
  const view = await upstreamView(deps);
  const issues = await collectIssues(deps, milestone, 'app', upstreamDays(view));
  if (issues.some((i) => view.notCurrent.has(i.key))) return undefined;
  const graph = buildGraph(issues, milestone);
  if ('error' in graph) return undefined;
  // The plan of the circuit this site proves with (P1 item 3): with staffing, a step is compared on the staffed plan.
  const plan = boundPlan(BOUND_CIRCUIT, graph.tasks, graph.edges, graph.milestoneIdx);
  if ('error' in plan) return undefined;
  const step = pickBound(plan.finish[graph.milestoneIdx] ?? 0, LADDER_DAYS);
  return step === 'beyond' ? undefined : step;
}

export interface BoundCheck {
  /** Sent bounds whose plan was read this run. */
  checked: number;
  /** Of every sent bound that is now marked "refresh due", whether or not it was first marked this run. */
  stale: number;
  /** Completion notices sent this run (P2): a sent bound's milestone was found resolved, recorded in the log and told to the partner. */
  completed: number;
}

/**
 * P2: the milestone is read once per cadence, as the app. `undefined` while it is open (the plan is then compared as before);
 * the time it was resolved when it is not (Jira's own, or this clock's if Jira gave none). Throws when Jira cannot be read.
 */
async function resolvedAtOf(deps: Deps, milestone: string): Promise<number | undefined> {
  const facts = await deps.platform.jira.getIssue(milestone, 'app');
  return facts?.resolved === true ? (facts.resolvedAt ?? deps.now()) : undefined;
}

export async function checkSentBounds(deps: Deps): Promise<BoundCheck> {
  const out: BoundCheck = { checked: 0, stale: 0, completed: 0 };
  for (const { id } of (await listPartners(deps)).filter((p) => p.state === 'active')) {
    for (const { ref, rec } of await listBoundRequestsIn(deps, id)) {
      if (rec.sent === undefined) continue; // asked, not answered yet: nothing was sent to compare with
      const sent = rec.sent;
      // A finished completion (notice sent, or out of window) is never read again: nothing it could find is left to act on.
      if (rec.completion?.state === 'sent' || rec.completion?.state === 'late') continue;
      // Looked at: the send itself, or the latest check. A cadence must pass before the plan is read again.
      if (deps.now() - Math.max(sent.at, rec.checkedAt ?? 0) < HEARTBEAT_MS) {
        if (rec.stale !== undefined) out.stale++;
        continue;
      }
      let step: number | undefined;
      let resolvedAt: number | undefined;
      try {
        // A leaf that was written but could not be paid for yet needs no new read: its day is already in the log.
        resolvedAt = rec.completion === undefined ? await resolvedAtOf(deps, sent.milestone) : rec.completion.day;
        if (resolvedAt === undefined) step = await stepToday(deps, sent.milestone);
      } catch {
        // A Jira error is not a change in the plan. Leave the record as it was: the next hourly run tries again.
        deps.log('heartbeat.bound_unreadable', { partner: id });
        continue;
      }
      out.checked++;
      const now = deps.now();
      if (resolvedAt !== undefined) {
        // The milestone is done: there is no plan left to compare, so no "refresh due" either (it would read as a slip).
        try {
          const state = await completeSent(deps, id, ref, { ...withoutStale(rec), checkedAt: now }, resolvedAt);
          if (state === 'sent') out.completed++;
        } catch {
          deps.log('heartbeat.completion_failed', { partner: id }); // the leaf, if written, is kept; the next run goes on from it
        }
        continue;
      }
      if (step === sent.days) {
        await saveBoundRequestIn(deps, id, ref, { ...withoutStale(rec), checkedAt: now });
        continue;
      }
      out.stale++;
      const first = rec.stale === undefined;
      let told = rec.stale?.told ?? false;
      if (!told) {
        try {
          await deps.platform.jira.addComment(sent.milestone, refreshDueNote());
          told = true;
        } catch {
          deps.log('heartbeat.note_failed', { partner: id }); // a missing scope must not hide the mark; tried again next check
        }
      }
      await saveBoundRequestIn(deps, id, ref, { ...rec, checkedAt: now, stale: { since: rec.stale?.since ?? now, told } });
      deps.log('heartbeat.bound_moved', { partner: id, first });
    }
  }
  return out;
}
