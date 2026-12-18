// technical-doc §5.9: longest-path finish times by topological order. These finish times are the witness the
// circuit checks; the circuit only needs them to satisfy its inequalities, and the longest path is the smallest
// assignment that does.
import type { Edge, Task } from '../types/schedule';

/**
 * 'cycle': active tasks form a cycle (no proof is made, the user is told).
 * 'bad-edge': an edge endpoint is out of range, or an active edge touches an inactive task. buildGraph never
 *   produces either; the circuit would be unsatisfiable, so fail here with a name.
 * 'bad-milestone': the milestone is out of range or inactive (circuit constraint 5).
 */
export type PlanError = 'cycle' | 'bad-edge' | 'bad-milestone';

const isIndex = (v: number, n: number): boolean => Number.isInteger(v) && v >= 0 && v < n;

export function planSchedule(
  tasks: readonly Task[],
  edges: readonly Edge[],
  milestoneIdx: number,
): { finish: number[] } | { error: PlanError } {
  const n = tasks.length;
  const milestone = isIndex(milestoneIdx, n) ? tasks[milestoneIdx] : undefined;
  if (milestone === undefined || milestone.active !== 1) return { error: 'bad-milestone' };

  const successors: number[][] = Array.from({ length: n }, () => []);
  const indegree: number[] = new Array<number>(n).fill(0);
  for (const e of edges) {
    if (!isIndex(e.from, n) || !isIndex(e.to, n)) return { error: 'bad-edge' };
    if (e.active !== 1) continue;
    if (tasks[e.from]?.active !== 1 || tasks[e.to]?.active !== 1) return { error: 'bad-edge' };
    successors[e.from]?.push(e.to);
    indegree[e.to] = (indegree[e.to] ?? 0) + 1;
  }

  const finish: number[] = new Array<number>(n).fill(0);
  const start: number[] = new Array<number>(n).fill(0); // max finish over processed predecessors
  const queue: number[] = [];
  let activeCount = 0;
  tasks.forEach((t, i) => {
    if (t.active !== 1) return;
    activeCount++;
    if (indegree[i] === 0) queue.push(i);
  });

  let done = 0;
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head] as number;
    finish[u] = (tasks[u]?.durationDays ?? 0) + (start[u] ?? 0);
    done++;
    for (const v of successors[u] ?? []) {
      start[v] = Math.max(start[v] ?? 0, finish[u] ?? 0);
      indegree[v] = (indegree[v] ?? 0) - 1;
      if (indegree[v] === 0) queue.push(v);
    }
  }
  return done === activeCount ? { finish } : { error: 'cycle' };
}
