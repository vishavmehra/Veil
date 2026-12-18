// P1 item 3 (design-doc §12.4): the staffed plan. One person does one task at a time; a task with no assignee (0) has
// nobody to wait for. These tests state what "feasible" means and check the planner against it, example by example and
// over random plans.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import { planStaffed } from '../../packages/core/src/schedule/staffing';
import type { StaffedPlan } from '../../packages/core/src/schedule/staffing';
import type { Edge, Task } from '../../packages/core/src/types/schedule';
import { feasibilityProblems } from '../helpers/staffing-feasible';

const task = (idx: number, durationDays: number, assignee = 0, active: 0 | 1 = 1): Task => ({ idx, durationDays, assignee, active });
const edge = (from: number, to: number, active: 0 | 1 = 1): Edge => ({ from, to, active });

function staffed(tasks: Task[], edges: Edge[], m: number): StaffedPlan {
  const r = planStaffed(tasks, edges, m);
  if ('error' in r) throw new Error(`unexpected ${r.error}`);
  return r;
}

describe('planStaffed: examples', () => {
  it('with nobody assigned it is the precedence-only plan', () => {
    const tasks = [task(0, 2), task(1, 3), task(2, 4), task(3, 1)];
    const edges = [edge(0, 3), edge(1, 3), edge(2, 3)];
    const p = staffed(tasks, edges, 3);
    const base = planSchedule(tasks, edges, 3);
    if ('error' in base) throw new Error('base failed');
    expect(p.finish).toEqual(base.finish);
    expect(p.milestoneFinish).toBe(5);
    expect(p.precedenceFinish).toBe(5);
    expect(p.people).toBe(0);
  });

  it('one person doing two parallel tasks takes the two durations, not the longer one', () => {
    const tasks = [task(0, 3, 1), task(1, 3, 1), task(2, 1)];
    const p = staffed(tasks, [edge(0, 2), edge(1, 2)], 2);
    expect(p.precedenceFinish).toBe(4);
    expect(p.milestoneFinish).toBe(7);
    expect(p.people).toBe(1);
    expect(feasibilityProblems(tasks, [edge(0, 2), edge(1, 2)], p)).toEqual([]);
  });

  it('two people do the same two tasks side by side', () => {
    const tasks = [task(0, 3, 1), task(1, 3, 2), task(2, 1)];
    const p = staffed(tasks, [edge(0, 2), edge(1, 2)], 2);
    expect(p.milestoneFinish).toBe(4);
    expect(p.people).toBe(2);
  });

  it('starts the person whose work leads to the longest remaining path first', () => {
    // Person 1 has X (1 day, then a 5-day chain by person 2) and Y (4 days, straight to the milestone).
    // X first: X [0,1], chain [1,6], Y [1,5], milestone 6. Y first would end at 10.
    const tasks = [task(0, 1, 1), task(1, 4, 1), task(2, 5, 2), task(3, 0)];
    const edges = [edge(0, 2), edge(2, 3), edge(1, 3)];
    const p = staffed(tasks, edges, 3);
    expect(p.milestoneFinish).toBe(6);
    expect(p.start[0]).toBe(0);
    expect(feasibilityProblems(tasks, edges, p)).toEqual([]);
  });

  it('a single person doing everything takes the sum of all durations', () => {
    const tasks = [task(0, 2, 1), task(1, 3, 1), task(2, 4, 1), task(3, 1, 1)];
    const edges = [edge(0, 3), edge(1, 3), edge(2, 3)];
    expect(staffed(tasks, edges, 3).milestoneFinish).toBe(10);
  });

  it('an unassigned task waits for its blockers but never for a person', () => {
    const tasks = [task(0, 4, 1), task(1, 4, 0), task(2, 4, 0), task(3, 0)];
    const edges = [edge(0, 3), edge(1, 3), edge(2, 3)];
    expect(staffed(tasks, edges, 3).milestoneFinish).toBe(4);
  });

  it('a zero-day task takes no time from the person who owns it', () => {
    const tasks = [task(0, 0, 1), task(1, 5, 1), task(2, 0)];
    const edges = [edge(0, 2), edge(1, 2)];
    const p = staffed(tasks, edges, 2);
    expect(p.milestoneFinish).toBe(5);
    expect(feasibilityProblems(tasks, edges, p)).toEqual([]);
  });

  it('padding rows stay at day 0 and are not counted as people', () => {
    const tasks = [task(0, 2, 1), task(1, 1), task(2, 0, 7, 0), task(3, 0, 0, 0)];
    const p = staffed(tasks, [edge(0, 1)], 1);
    expect(p.start.slice(2)).toEqual([0, 0]);
    expect(p.finish.slice(2)).toEqual([0, 0]);
    expect(p.people).toBe(1);
  });

  it('lists the placed tasks in an order where blockers come first, and leaves padding out', () => {
    const tasks = [task(0, 1, 1), task(1, 4, 1), task(2, 5, 2), task(3, 0), task(4, 0, 0, 0)];
    const edges = [edge(0, 2), edge(2, 3), edge(1, 3)];
    const p = staffed(tasks, edges, 3);
    expect([...p.order].sort()).toEqual([0, 1, 2, 3]);
    for (const e of edges) expect(p.order.indexOf(e.from)).toBeLessThan(p.order.indexOf(e.to));
    expect(p.order.indexOf(0)).toBeLessThan(p.order.indexOf(1)); // person 1 does the short feeder first
  });

  it('reports the same errors as the precedence-only plan', () => {
    const ts = [task(0, 1), task(1, 1)];
    expect(planStaffed(ts, [edge(0, 1), edge(1, 0)], 1)).toEqual({ error: 'cycle' });
    expect(planStaffed(ts, [], 9)).toEqual({ error: 'bad-milestone' });
    expect(planStaffed(ts, [edge(0, 9)], 0)).toEqual({ error: 'bad-edge' });
  });
});

interface Case {
  tasks: Task[];
  edges: Edge[];
  milestone: number;
}

/** A random plan: edges only run from a lower to a higher rank (so no cycle), assignees 0..3, a few padding rows. */
const caseArb: fc.Arbitrary<Case> = fc.integer({ min: 2, max: 12 }).chain((n) =>
  fc
    .record({
      rows: fc.array(fc.record({ d: fc.integer({ min: 0, max: 12 }), who: fc.integer({ min: 0, max: 3 }) }), { minLength: n, maxLength: n }),
      raw: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 30 }),
      perm: fc.shuffledSubarray(Array.from({ length: n }, (_, i) => i), { minLength: n, maxLength: n }),
      pad: fc.integer({ min: 0, max: 3 }),
    })
    .map(({ rows, raw, perm, pad }) => {
      const seen = new Set<string>();
      const tasks: Task[] = Array.from({ length: n + pad }, (_, i) => task(i, 0, 0, 0));
      rows.forEach((r, rank) => {
        const idx = perm[rank] as number;
        tasks[idx] = task(idx, r.d, r.who);
      });
      const edges: Edge[] = [];
      for (const [x, y] of raw) {
        const [a, b] = x < y ? [x, y] : [y, x];
        if (a === b || seen.has(`${a}:${b}`)) continue;
        seen.add(`${a}:${b}`);
        edges.push(edge(perm[a] as number, perm[b] as number));
      }
      return { tasks, edges, milestone: perm[n - 1] as number };
    }),
);

describe('planStaffed: properties', () => {
  it('is always a feasible schedule: lengths, blockers and one task at a time per person', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        expect(feasibilityProblems(c.tasks, c.edges, staffed(c.tasks, c.edges, c.milestone))).toEqual([]);
      }),
    );
  });

  it('is never earlier than the precedence-only plan, and never later than doing everything in a row', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const p = staffed(c.tasks, c.edges, c.milestone);
        const base = planSchedule(c.tasks, c.edges, c.milestone);
        if ('error' in base) throw new Error('base failed');
        expect(p.precedenceFinish).toBe(base.finish[c.milestone]);
        expect(p.milestoneFinish).toBeGreaterThanOrEqual(p.precedenceFinish);
        const total = c.tasks.reduce((s, t) => s + (t.active === 1 ? t.durationDays : 0), 0);
        expect(p.milestoneFinish).toBeLessThanOrEqual(total);
        p.finish.forEach((f, i) => expect(f).toBeGreaterThanOrEqual(base.finish[i] ?? 0));
      }),
    );
  });

  it('is the precedence-only plan when nobody is assigned', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const open = c.tasks.map((t) => ({ ...t, assignee: 0 }));
        const base = planSchedule(open, c.edges, c.milestone);
        if ('error' in base) throw new Error('base failed');
        expect(staffed(open, c.edges, c.milestone).finish).toEqual(base.finish);
      }),
    );
  });

  it('lists every active task once, blockers first, and each person\'s tasks in the order they are done', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const p = staffed(c.tasks, c.edges, c.milestone);
        const active = c.tasks.filter((t) => t.active === 1).map((t) => t.idx);
        expect([...p.order].sort((a, b) => a - b)).toEqual(active);
        for (const e of c.edges) expect(p.order.indexOf(e.from)).toBeLessThan(p.order.indexOf(e.to));
        const byPerson = new Map<number, number[]>();
        for (const i of p.order) {
          const who = c.tasks[i]?.assignee ?? 0;
          if (who !== 0) byPerson.set(who, [...(byPerson.get(who) ?? []), i]);
        }
        for (const list of byPerson.values())
          list.slice(1).forEach((i, k) => expect(p.start[i] ?? 0).toBeGreaterThanOrEqual(p.finish[list[k] as number] ?? 0));
      }),
    );
  });

  it('is the longest path once each person\'s order is added as extra blockers (so the existing circuit would accept it)', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const p = staffed(c.tasks, c.edges, c.milestone);
        const last = new Map<number, number>();
        const chain: Edge[] = [];
        for (const i of p.order) {
          const who = c.tasks[i]?.assignee ?? 0;
          if (who === 0) continue;
          const before = last.get(who);
          if (before !== undefined) chain.push(edge(before, i));
          last.set(who, i);
        }
        const longest = planSchedule(c.tasks, [...c.edges, ...chain], c.milestone);
        if ('error' in longest) throw new Error(`chain edges made ${longest.error}`);
        expect(longest.finish[c.milestone]).toBe(p.milestoneFinish);
        p.finish.forEach((f, i) => expect(longest.finish[i] ?? 0).toBeLessThanOrEqual(f));
      }),
    );
  });

  it('is repeatable', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        expect(staffed(c.tasks, c.edges, c.milestone)).toEqual(staffed(c.tasks, c.edges, c.milestone));
      }),
    );
  });
});
