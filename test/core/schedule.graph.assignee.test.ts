// P1 item 3: the assignee a Jira issue has becomes a small integer on the task (technical-doc §3.6, 0 = unassigned). The
// account id itself goes no further than buildGraph, and the commitment is the same with or without assignees (P-12).
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../../packages/core/src/schedule/graph';
import type { IssueInput } from '../../packages/core/src/schedule/graph';
import { commitmentPreimage } from '../../packages/core/src/schedule/witness';

const issues: IssueInput[] = [
  { key: 'A-1', remainingDays: 2, blocks: ['A-4'], assignee: '5b10ac8d82e05b22cc7d4ef5' },
  { key: 'A-2', remainingDays: 3, blocks: ['A-4'], assignee: '712020:0f1e2d3c' },
  { key: 'A-3', remainingDays: 1, blocks: ['A-4'], assignee: '5b10ac8d82e05b22cc7d4ef5' },
  { key: 'A-4', remainingDays: 0, blocks: [], assignee: null },
];

/** The same issues with no `assignee` key at all. */
function withoutAssignees(): IssueInput[] {
  return issues.map((i) => ({ key: i.key, remainingDays: i.remainingDays, blocks: i.blocks }));
}

function graphOf(input: readonly IssueInput[]) {
  const g = buildGraph(input, 'A-4');
  if ('error' in g) throw new Error(g.error);
  return g;
}

describe('buildGraph: assignees', () => {
  it('numbers people from 1 in the order they first appear, and 0 for nobody', () => {
    expect(graphOf(issues).tasks.slice(0, 5).map((t) => t.assignee)).toEqual([1, 2, 1, 0, 0]);
  });

  it('keeps every task at 0 when the issues carry no assignee at all', () => {
    const bare = withoutAssignees();
    expect(graphOf(bare).tasks.every((t) => t.assignee === 0)).toBe(true);
  });

  it('treats an empty id as nobody, and leaves padding rows at 0', () => {
    const g = graphOf([{ key: 'A-4', remainingDays: 1, blocks: [], assignee: '' }]);
    expect(g.tasks[0]?.assignee).toBe(0);
    expect(g.tasks.slice(1).every((t) => t.assignee === 0 && t.active === 0)).toBe(true);
  });

  it('uses the first listing of an issue, assignee included', () => {
    const g = graphOf([{ ...issues[0] as IssueInput }, { ...(issues[0] as IssueInput), assignee: 'someone-else' }, ...issues.slice(3)]);
    expect(g.tasks.slice(0, 2).map((t) => t.assignee)).toEqual([1, 0]);
  });

  it('puts no account id anywhere in the graph', () => {
    const wire = JSON.stringify(graphOf(issues));
    expect(wire).not.toContain('5b10ac8d');
    expect(wire).not.toContain('712020');
  });

  it('does not change what is committed: the commitment preimage ignores assignees', () => {
    const bare = withoutAssignees();
    const a = graphOf(issues);
    const b = graphOf(bare);
    expect(commitmentPreimage(7n, 9n, a.milestoneIdx, a.tasks, a.edges)).toEqual(commitmentPreimage(7n, 9n, b.milestoneIdx, b.tasks, b.edges));
  });
});
