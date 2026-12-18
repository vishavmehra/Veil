// design-doc §12.4 (P1): the staffed plan. One person does one task at a time; a task with no assignee (0) has nobody to
// share, so it waits only for its blockers, as in the precedence-only plan (plan.ts). The result is one feasible
// schedule and its length. It is an upper bound on the best possible staffed finish, not the best one: any feasible
// schedule is enough to say "a plan exists within B days" (D-15), and a smaller one only tightens it.
//
// While BOUND_CIRCUIT is 'parallel' (the shipped value) nothing here is part of a proof: the figure is shown to the supplier
// on their own device and never sent (I-1). With 'staffed', this plan is the one proved (bound-circuit.ts, P1 item 3) by
// circuits/schedule_bound_staffed.circom; staffing-witness.ts holds the extra witness it takes.
import type { Edge, Task } from '../types/schedule';
import { planSchedule } from './plan';
import type { PlanError } from './plan';

export interface StaffedPlan {
  /** Working day each task starts, by task index. 0 for padding rows. */
  start: number[];
  /** Working day each task ends: `start + durationDays`. 0 for padding rows. */
  finish: number[];
  /** When the milestone ends with people counted. The staffed figure. */
  milestoneFinish: number;
  /** When the milestone ends with nobody counted (plan.ts). `milestoneFinish` is never smaller. */
  precedenceFinish: number;
  /** Distinct assignees (not 0) on active tasks. 0 means the figure equals the precedence-only one. */
  people: number;
  /**
   * Active tasks in the order they were placed. A task comes after all its blockers, and one person's tasks appear in the
   * order that person does them, so it is also a valid order for the witness and for chain edges (staffing-witness.ts).
   */
  order: number[];
}

/**
 * Longest path from the start of each task to the milestone's end; -1 for a task that does not lead to it. The plan is
 * acyclic (planSchedule checked), so the recursion ends, and it is at most MAX_TASKS deep.
 */
function tailLengths(tasks: readonly Task[], succs: readonly number[][], milestoneIdx: number): number[] {
  const memo: (number | undefined)[] = new Array<number | undefined>(tasks.length).fill(undefined);
  const tailOf = (i: number): number => {
    const known = memo[i];
    if (known !== undefined) return known;
    let best = -1;
    if (i === milestoneIdx) best = 0;
    else for (const s of succs[i] ?? []) best = Math.max(best, tailOf(s));
    const own = tasks[i]?.durationDays ?? 0;
    const value = best < 0 ? -1 : own + best;
    memo[i] = value;
    return value;
  };
  return tasks.map((_, i) => tailOf(i));
}

/**
 * List scheduling over whole days. At each day, in priority order, every task whose blockers have ended and whose person
 * is free starts. Priority: longest path to the milestone first (so the work the milestone waits longest for is done
 * first), then the longer task, then the lower index. Same input, same plan.
 * ponytail: one priority rule; the best staffed plan is NP-hard to find. Try a few rules and keep the smallest finish if
 * the figure turns out too loose in practice.
 */
export function planStaffed(
  tasks: readonly Task[],
  edges: readonly Edge[],
  milestoneIdx: number,
): StaffedPlan | { error: PlanError } {
  const base = planSchedule(tasks, edges, milestoneIdx);
  if ('error' in base) return base;
  const n = tasks.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succs: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    if (e.active !== 1) continue;
    preds[e.to]?.push(e.from);
    succs[e.from]?.push(e.to);
  }
  const tail = tailLengths(tasks, succs, milestoneIdx);
  const days = (i: number): number => tasks[i]?.durationDays ?? 0;
  const order = tasks
    .map((_, i) => i)
    .filter((i) => tasks[i]?.active === 1)
    .sort((a, b) => (tail[b] ?? 0) - (tail[a] ?? 0) || days(b) - days(a) || a - b);

  const start: number[] = new Array<number>(n).fill(0);
  const finish: number[] = new Array<number>(n).fill(0);
  const placed: boolean[] = new Array<boolean>(n).fill(false);
  const freeAt = new Map<number, number>(); // assignee -> the day they finish their last task
  const placedOrder: number[] = [];
  let left = order.length;
  let day = 0;
  while (left > 0) {
    // Several passes in one day: a task of zero days frees its blocked tasks (and its person) on the same day.
    for (let started = true; started; ) {
      started = false;
      for (const i of order) {
        if (placed[i] === true || !(preds[i] ?? []).every((p) => placed[p] === true && (finish[p] ?? 0) <= day)) continue;
        const who = tasks[i]?.assignee ?? 0;
        if (who !== 0 && (freeAt.get(who) ?? 0) > day) continue;
        placed[i] = true;
        placedOrder.push(i);
        start[i] = day;
        finish[i] = day + days(i);
        if (who !== 0) freeAt.set(who, finish[i] ?? day);
        left--;
        started = true;
      }
    }
    // Next day anything changes: the earliest end of a task still running.
    const next = order.reduce((m, i) => ((finish[i] ?? 0) > day && placed[i] === true ? Math.min(m, finish[i] ?? m) : m), Infinity);
    if (next === Infinity) break;
    day = next;
  }
  if (left > 0) return { error: 'cycle' }; // unreachable for a plan planSchedule accepted

  const people = new Set(order.map((i) => tasks[i]?.assignee ?? 0).filter((a) => a !== 0)).size;
  return {
    start,
    finish,
    milestoneFinish: finish[milestoneIdx] ?? 0,
    precedenceFinish: base.finish[milestoneIdx] ?? 0,
    people,
    order: placedOrder,
  };
}
