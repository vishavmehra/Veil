import { describe, expect, it } from 'vitest';
import { DEFAULT_TASK_DAYS, MAX_EDGES, MAX_TASKS } from '../../packages/core/src/config';
import { buildGraph } from '../../packages/core/src/schedule/graph';
import type { IssueInput } from '../../packages/core/src/schedule/graph';

const issue = (key: string, remainingDays: number | null, blocks: string[] = []): IssueInput => ({
  key,
  remainingDays,
  blocks,
});

function ok(result: ReturnType<typeof buildGraph>) {
  if ('error' in result) throw new Error(`unexpected error ${result.error}`);
  return result;
}

describe('buildGraph', () => {
  it('pads tasks and edges to the circuit sizes and finds the milestone', () => {
    const g = ok(buildGraph([issue('A', 2, ['B']), issue('B', 4, ['M']), issue('M', 1)], 'M'));
    expect(g.tasks).toHaveLength(MAX_TASKS);
    expect(g.edges).toHaveLength(MAX_EDGES);
    expect(g.milestoneIdx).toBe(2);
    expect(g.tasks.slice(0, 3)).toEqual([
      { idx: 0, durationDays: 2, assignee: 0, active: 1 },
      { idx: 1, durationDays: 4, assignee: 0, active: 1 },
      { idx: 2, durationDays: 1, assignee: 0, active: 1 },
    ]);
    expect(g.tasks[3]).toEqual({ idx: 3, durationDays: 0, assignee: 0, active: 0 });
    expect(g.tasks[MAX_TASKS - 1]).toEqual({ idx: MAX_TASKS - 1, durationDays: 0, assignee: 0, active: 0 });
    expect(g.edges.slice(0, 2)).toEqual([
      { from: 0, to: 1, active: 1 },
      { from: 1, to: 2, active: 1 },
    ]);
    expect(g.edges[2]).toEqual({ from: 0, to: 0, active: 0 });
    expect(g.edges.filter((e) => e.active === 1)).toHaveLength(2);
  });

  it('runs the edge from the blocker to the blocked issue', () => {
    const g = ok(buildGraph([issue('late', 1), issue('early', 1, ['late'])], 'late'));
    expect(g.edges[0]).toEqual({ from: 1, to: 0, active: 1 });
  });

  it('gives unestimated issues the default, rounds up, and clamps to 0..365', () => {
    const days = (n: number | null): number | undefined => {
      const g = ok(buildGraph([issue('M', n)], 'M'));
      return g.tasks[0]?.durationDays;
    };
    expect(days(null)).toBe(DEFAULT_TASK_DAYS);
    expect(days(Number.NaN)).toBe(DEFAULT_TASK_DAYS);
    expect(days(Number.POSITIVE_INFINITY)).toBe(DEFAULT_TASK_DAYS);
    expect(days(0)).toBe(0);
    expect(days(0.1)).toBe(1);
    expect(days(2.0)).toBe(2);
    expect(days(2.01)).toBe(3);
    expect(days(-4)).toBe(0);
    expect(days(-0.5)).toBe(0);
    expect(days(365)).toBe(365);
    expect(days(364.2)).toBe(365);
    expect(days(10_000)).toBe(365);
  });

  it('drops links to issues outside the list, merges duplicate links, keeps the first duplicate issue', () => {
    const g = ok(
      buildGraph([issue('A', 1, ['M', 'M', 'OUTSIDE']), issue('M', 5), issue('A', 99, ['M'])], 'M'),
    );
    expect(g.edges.filter((e) => e.active === 1)).toEqual([{ from: 0, to: 1, active: 1 }]);
    expect(g.tasks[0]?.durationDays).toBe(1);
    expect(g.tasks[2]?.active).toBe(0);
  });

  it('keeps a self-link so the planner can report the cycle', () => {
    const g = ok(buildGraph([issue('M', 1, ['M'])], 'M'));
    expect(g.edges[0]).toEqual({ from: 0, to: 0, active: 1 });
  });

  it('accepts exactly MAX_TASKS issues and MAX_EDGES links', () => {
    const issues = Array.from({ length: MAX_TASKS }, (_, i) => issue(`T${i}`, 1));
    expect('error' in buildGraph(issues, 'T0')).toBe(false);

    // 64 issues, exactly 128 distinct links: every issue blocks the next two (wrapping).
    const dense = Array.from({ length: MAX_TASKS }, (_, i) =>
      issue(`T${i}`, 1, [`T${(i + 1) % MAX_TASKS}`, `T${(i + 2) % MAX_TASKS}`]),
    );
    const g = ok(buildGraph(dense, 'T0'));
    expect(g.edges.every((e) => e.active === 1)).toBe(true);
  });

  it('errors: too many tasks, too many edges, milestone not found', () => {
    const many = Array.from({ length: MAX_TASKS + 1 }, (_, i) => issue(`T${i}`, 1));
    expect(buildGraph(many, 'T0')).toEqual({ error: 'too-many-tasks' });

    const tooDense = Array.from({ length: MAX_TASKS }, (_, i) =>
      issue(`T${i}`, 1, [`T${(i + 1) % MAX_TASKS}`, `T${(i + 2) % MAX_TASKS}`]),
    );
    tooDense[0] = issue('T0', 1, ['T1', 'T2', 'T3']);
    expect(buildGraph(tooDense, 'T0')).toEqual({ error: 'too-many-edges' });

    expect(buildGraph([issue('A', 1)], 'Z')).toEqual({ error: 'milestone-not-found' });
    expect(buildGraph([], 'Z')).toEqual({ error: 'milestone-not-found' });
  });
});
