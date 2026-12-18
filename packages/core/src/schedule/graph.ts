// technical-doc §5.9: build the padded task and edge lists the circuit expects from a supplier's issues.
// `Task.assignee` (§3.6) is filled from the Jira assignee for the staffing figure (staffing.ts). It is not committed and
// the circuit does not read it (witness.ts).
import { DEFAULT_TASK_DAYS, MAX_EDGES, MAX_TASKS } from '../config';
import type { Edge, Task } from '../types/schedule';

// CONFIG-GAP: technical-doc §3.6 caps `durationDays` at 365, but config.ts has no constant for it.
const MAX_TASK_DAYS = 365;

/** One unresolved issue under the milestone. `blocks` lists the keys of issues this one must precede. */
export interface IssueInput {
  key: string;
  remainingDays: number | null; // null or non-finite: unestimated
  blocks: readonly string[];
  /**
   * P1: who the issue is assigned to, as the tracker names them (an account id). Optional; null, undefined and '' all
   * mean nobody. It stops here: buildGraph turns each distinct id into a small number and the id goes no further.
   */
  assignee?: string | null;
}

export type GraphError = 'too-many-tasks' | 'too-many-edges' | 'milestone-not-found';

export interface Graph {
  tasks: Task[]; // length MAX_TASKS
  edges: Edge[]; // length MAX_EDGES
  milestoneIdx: number;
}

/** Working days, rounded up, unestimated tasks take the default, clamped to 0..365. */
function durationOf(remainingDays: number | null): number {
  if (remainingDays === null || !Number.isFinite(remainingDays)) return DEFAULT_TASK_DAYS;
  return Math.min(MAX_TASK_DAYS, Math.max(0, Math.ceil(remainingDays)));
}

/**
 * Task order is issue order (the first occurrence of a key wins). An edge runs from the blocker to the blocked
 * issue, matching the circuit's `finish[to] >= finish[from] + duration[to]`. A `blocks` entry naming an issue
 * outside the list is dropped: it is not under this milestone. Duplicate edges are merged.
 */
export function buildGraph(issues: readonly IssueInput[], milestoneKey: string): Graph | { error: GraphError } {
  const unique: IssueInput[] = [];
  const index = new Map<string, number>();
  for (const issue of issues) {
    if (index.has(issue.key)) continue;
    index.set(issue.key, unique.length);
    unique.push(issue);
  }
  if (unique.length > MAX_TASKS) return { error: 'too-many-tasks' };
  const milestoneIdx = index.get(milestoneKey);
  if (milestoneIdx === undefined) return { error: 'milestone-not-found' };

  const pairs = new Set<string>();
  const edges: Edge[] = [];
  unique.forEach((issue, from) => {
    for (const target of issue.blocks) {
      const to = index.get(target);
      if (to === undefined || pairs.has(`${from}:${to}`)) continue;
      pairs.add(`${from}:${to}`);
      edges.push({ from, to, active: 1 });
    }
  });
  if (edges.length > MAX_EDGES) return { error: 'too-many-edges' };

  // People are numbered from 1 in the order they first appear. The number means nothing outside this snapshot.
  const people = new Map<string, number>();
  const personOf = (id: string | null | undefined): number => {
    if (id === null || id === undefined || id === '') return 0;
    const known = people.get(id);
    if (known !== undefined) return known;
    people.set(id, people.size + 1);
    return people.size;
  };

  const tasks: Task[] = [];
  for (let idx = 0; idx < MAX_TASKS; idx++) {
    const issue = unique[idx];
    tasks.push(
      issue === undefined
        ? { idx, durationDays: 0, assignee: 0, active: 0 }
        : { idx, durationDays: durationOf(issue.remainingDays), assignee: personOf(issue.assignee), active: 1 },
    );
  }
  while (edges.length < MAX_EDGES) edges.push({ from: 0, to: 0, active: 0 });
  return { tasks, edges, milestoneIdx };
}
