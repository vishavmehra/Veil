// The meaning of "feasible" for a staffed plan, written once (design-doc §12.4): every task has its own length, starts at
// day 0 or later, starts after each blocker has finished, and a person is never on two tasks at the same time. A task with
// no assignee (0) has no person to share. Used by the planner tests and by the circuit-witness tests.
import type { StaffedPlan } from '../../packages/core/src/schedule/staffing';
import type { Edge, Task } from '../../packages/core/src/types/schedule';

export function feasibilityProblems(tasks: readonly Task[], edges: readonly Edge[], p: StaffedPlan): string[] {
  const problems: string[] = [];
  tasks.forEach((t, i) => {
    if (t.active !== 1) return;
    if ((p.finish[i] ?? -1) - (p.start[i] ?? 0) !== t.durationDays) problems.push(`task ${i}: length`);
    if ((p.start[i] ?? -1) < 0) problems.push(`task ${i}: starts before day 0`);
  });
  for (const e of edges) {
    if (e.active !== 1) continue;
    if ((p.start[e.to] ?? 0) < (p.finish[e.from] ?? 0)) problems.push(`edge ${e.from}->${e.to}: starts before its blocker ends`);
  }
  for (const a of tasks) {
    for (const b of tasks) {
      if (a.idx >= b.idx || a.active !== 1 || b.active !== 1 || a.assignee === 0 || a.assignee !== b.assignee) continue;
      const apart = (p.finish[a.idx] ?? 0) <= (p.start[b.idx] ?? 0) || (p.finish[b.idx] ?? 0) <= (p.start[a.idx] ?? 0);
      if (!apart) problems.push(`tasks ${a.idx} and ${b.idx}: the same person at the same time`);
    }
  }
  return problems;
}
