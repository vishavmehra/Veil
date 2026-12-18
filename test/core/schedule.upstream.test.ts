// Two hops (roadmap §2.2 #7): a sub-supplier's verified bound stands in for the estimate of the task that waits on it.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { LADDER_DAYS } from '../../packages/core/src/config';
import { buildGraph, type IssueInput } from '../../packages/core/src/schedule/graph';
import { pickBound } from '../../packages/core/src/schedule/ladder';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import { boundCoversUpstream, upstreamKeysIn, withUpstreamDays } from '../../packages/core/src/schedule/upstream';

const issue = (key: string, remainingDays: number | null, blocks: string[] = []): IssueInput => ({ key, remainingDays, blocks });

describe('withUpstreamDays', () => {
  it('replaces the estimate of a named issue and leaves every other issue as it was', () => {
    const issues = [issue('S-1', 2, ['S-2']), issue('S-2', null, ['S-3']), issue('S-3', 4)];
    const out = withUpstreamDays(issues, new Map([['S-2', 14]]));
    expect(out.map((i) => i.remainingDays)).toEqual([2, 14, 4]);
    expect(out.map((i) => i.blocks)).toEqual(issues.map((i) => i.blocks));
  });

  it('does not change its input, and ignores a name that is not in the plan', () => {
    const issues = [issue('S-1', 2)];
    const out = withUpstreamDays(issues, new Map([['S-9', 7]]));
    expect(out).toEqual(issues);
    withUpstreamDays(issues, new Map([['S-1', 7]]));
    expect(issues[0]?.remainingDays).toBe(2);
  });

  it('returns the issues unchanged when there are no sub-supplier dates', () => {
    const issues = [issue('S-1', 2)];
    expect(withUpstreamDays(issues, new Map())).toEqual(issues);
  });
});

describe('upstreamKeysIn', () => {
  it('lists, in plan order, the issues of the plan that a sub-supplier date stands in for', () => {
    const issues = [issue('S-1', 1), issue('S-2', 1), issue('S-3', 1)];
    expect(upstreamKeysIn(issues, new Map([['S-3', 5], ['S-1', 7], ['S-8', 3]]))).toEqual(['S-1', 'S-3']);
    expect(upstreamKeysIn(issues, new Map())).toEqual([]);
  });
});

describe('boundCoversUpstream', () => {
  it('holds when the supplier is no sooner than the sub-supplier, and fails below it', () => {
    expect(boundCoversUpstream(10, 7)).toBe(true);
    expect(boundCoversUpstream(7, 7)).toBe(true);
    expect(boundCoversUpstream(5, 7)).toBe(false);
  });
});

describe('an honest supplier always covers the sub-supplier date it used (why `boundCoversUpstream` is a fair check)', () => {
  // Every task in a plan lies on a path to the milestone (collectIssues walks upstream from it), so the milestone cannot
  // finish before the longest single task; and the sub-supplier's bound is a rung, so the smallest rung that fits is at
  // least that rung.
  const dag = fc
    .integer({ min: 1, max: 9 })
    .chain((n) =>
      fc.record({
        n: fc.constant(n),
        // task i (< n-1) blocks at least one later task, so every task reaches the milestone n-1
        links: fc.array(fc.integer({ min: 0, max: 1_000 }), { minLength: n, maxLength: n }),
        extra: fc.array(fc.tuple(fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 8 })), { maxLength: 12 }),
        days: fc.array(fc.option(fc.integer({ min: 0, max: 20 }), { nil: null }), { minLength: n, maxLength: n }),
        up: fc.integer({ min: 0, max: n - 1 }),
        rung: fc.constantFrom(...LADDER_DAYS),
      }),
    );

  it('holds for random plans in which one task is a sub-supplier date', async () => {
    await fc.assert(
      fc.property(dag, ({ n, links, extra, days, up, rung }) => {
        const blocks: string[][] = Array.from({ length: n }, () => []);
        for (let i = 0; i < n - 1; i++) blocks[i]?.push(`S-${i + 1 + ((links[i] ?? 0) % (n - 1 - i))}`);
        for (const [a, b] of extra) if (a < b && b < n) blocks[a]?.push(`S-${b}`);
        const issues = Array.from({ length: n }, (_, i) => issue(`S-${i}`, days[i] ?? null, blocks[i] ?? []));
        const graph = buildGraph(withUpstreamDays(issues, new Map([[`S-${up}`, rung]])), `S-${n - 1}`);
        if ('error' in graph) return;
        const plan = planSchedule(graph.tasks, graph.edges, graph.milestoneIdx);
        if ('error' in plan) throw new Error(plan.error);
        const bound = pickBound(plan.finish[graph.milestoneIdx] ?? 0, LADDER_DAYS);
        if (bound === 'beyond') return; // no proof is made for it, so nothing is sent
        expect(boundCoversUpstream(bound, rung)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
