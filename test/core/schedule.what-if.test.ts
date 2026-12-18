// P2 (design-doc §12.4): the what-if ladder, supplier side. A change is applied to a copy of the padded plan, then the
// plan is read by the same planners the verified date uses. These tests state what each change means, that the input is
// never touched, and (over random plans) that a change moves the finish in the direction it must.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { LADDER_DAYS, MAX_EDGES, MAX_TASKS, MAX_TASK_DAYS } from '../../packages/core/src/config';
import { buildGraph } from '../../packages/core/src/schedule/graph';
import type { IssueInput } from '../../packages/core/src/schedule/graph';
import { pickBound } from '../../packages/core/src/schedule/ladder';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import { applyWhatIf, runWhatIf } from '../../packages/core/src/schedule/what-if';
import type { WhatIfChange } from '../../packages/core/src/schedule/what-if';
import type { Edge, Task } from '../../packages/core/src/types/schedule';

// FIX-1 (3d, Ann) and FIX-2 (3d, Ann) both block FIX-3 (1d). Indexes 0, 1, 2. Parallel finish 4; staffed finish 7.
const ISSUES: IssueInput[] = [
  { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
  { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
  { key: 'FIX-3', remainingDays: 1, blocks: [], assignee: null },
];

function plan(issues: readonly IssueInput[] = ISSUES, milestone = 'FIX-3') {
  const g = buildGraph(issues, milestone);
  if ('error' in g) throw new Error(g.error);
  return g;
}

function run(changes: WhatIfChange[], issues: readonly IssueInput[] = ISSUES) {
  const g = plan(issues);
  const r = runWhatIf(g.tasks, g.edges, g.milestoneIdx, changes);
  if ('error' in r) throw new Error(`unexpected ${r.error}`);
  return r;
}

describe('runWhatIf: the figures', () => {
  it('with no change, before and after are the same, and match the planners and the ladder', () => {
    const g = plan();
    const r = run([]);
    expect(r.after).toEqual(r.before);
    expect(r.before).toEqual({ parallelDays: 4, step: 5, staffedDays: 7, staffedStep: 7, people: 1 });
    const base = planSchedule(g.tasks, g.edges, g.milestoneIdx);
    if ('error' in base) throw new Error('base failed');
    expect(r.before.parallelDays).toBe(base.finish[g.milestoneIdx]);
    expect(r.before.step).toBe(pickBound(4, LADDER_DAYS));
  });

  it('a slip lengthens the work it sits on and moves the step when it crosses a rung', () => {
    const r = run([{ kind: 'slip', task: 0, days: 2 }]);
    expect(r.before.parallelDays).toBe(4);
    expect(r.after.parallelDays).toBe(6); // FIX-1 is now 5 days, then FIX-3 one day
    expect(r.before.step).toBe(5);
    expect(r.after.step).toBe(7);
    expect(r.after.staffedDays).toBe(9); // Ann does 5 then 3 then 1 (FIX-3 has nobody)
  });

  it('a slip on work that is not on the longest path changes nothing in the precedence figure', () => {
    const g = plan([
      { key: 'A', remainingDays: 8, blocks: ['M'] },
      { key: 'B', remainingDays: 1, blocks: ['M'] },
      { key: 'M', remainingDays: 1, blocks: [] },
    ], 'M');
    const x = runWhatIf(g.tasks, g.edges, g.milestoneIdx, [{ kind: 'slip', task: 1, days: 3 }]);
    if ('error' in x) throw new Error(x.error);
    expect(x.after.parallelDays).toBe(x.before.parallelDays);
  });

  it('a negative slip finishes early and never goes below zero days', () => {
    expect(run([{ kind: 'slip', task: 0, days: -2 }]).after.parallelDays).toBe(4); // FIX-2 still takes 3
    const early = run([{ kind: 'slip', task: 0, days: -99 }, { kind: 'slip', task: 1, days: -99 }]);
    expect(early.after.parallelDays).toBe(1);
  });

  it('a slip is clamped to the largest duration a task can hold', () => {
    const r = run([{ kind: 'slip', task: 0, days: MAX_TASK_DAYS }]);
    expect(r.after.parallelDays).toBe(MAX_TASK_DAYS + 1);
    expect(r.after.step).toBe('beyond');
    expect(r.after.staffedStep).toBe('beyond');
  });

  it('removing a task drops it and its edges; the work it blocked no longer waits for it', () => {
    const r = run([{ kind: 'remove', task: 0 }]);
    expect(r.after.parallelDays).toBe(4); // FIX-2 still 3, then FIX-3
    expect(r.after.staffedDays).toBe(4); // Ann now has one task, FIX-3 has nobody
    const both = run([{ kind: 'remove', task: 0 }, { kind: 'remove', task: 1 }]);
    expect(both.after.parallelDays).toBe(1);
    expect(both.after.people).toBe(0);
  });

  it('a new blocker from an existing task puts that task in front of the blocked one', () => {
    // FIX-2 must now wait for FIX-1: 3 + 3 + 1
    const r = run([{ kind: 'block', task: 1, by: 0 }]);
    expect(r.after.parallelDays).toBe(7);
    expect(r.after.step).toBe(7);
  });

  it('a blocker that is already there changes nothing', () => {
    const r = run([{ kind: 'block', task: 2, by: 0 }]);
    expect(r.after).toEqual(r.before);
  });

  it('a new outside wait delays the task it sits in front of, from day zero', () => {
    const r = run([{ kind: 'wait', task: 0, days: 5 }]);
    expect(r.after.parallelDays).toBe(9); // wait 5, FIX-1 3, FIX-3 1
    expect(run([{ kind: 'wait', task: 0, days: 1 }]).after.parallelDays).toBe(5);
    expect(run([{ kind: 'wait', task: 0, days: 1 }]).after.people).toBe(1); // the wait has nobody, so it adds no person
  });

  it('changes stack, in order', () => {
    const r = run([
      { kind: 'slip', task: 0, days: 2 },
      { kind: 'remove', task: 1 },
      { kind: 'wait', task: 2, days: 10 },
    ]);
    expect(r.after.parallelDays).toBe(11); // FIX-3 waits for the 10-day wait (FIX-1 ends at 5): 10 + 1
  });
});

describe('runWhatIf: what goes wrong is named, not guessed', () => {
  const g = plan();
  const err = (changes: WhatIfChange[]) => runWhatIf(g.tasks, g.edges, g.milestoneIdx, changes);

  it('a task that is not in the plan is a bad change', () => {
    expect(err([{ kind: 'slip', task: 9, days: 1 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'slip', task: -1, days: 1 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'remove', task: 1.5 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'slip', task: MAX_TASKS - 1, days: 1 }])).toEqual({ error: 'bad-change' }); // padding row
  });

  it('a removed task cannot be changed again', () => {
    expect(err([{ kind: 'remove', task: 0 }, { kind: 'slip', task: 0, days: 1 }])).toEqual({ error: 'bad-change' });
  });

  it('days must be whole, and a slip of zero is not a change', () => {
    expect(err([{ kind: 'slip', task: 0, days: 0 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'slip', task: 0, days: 1.5 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'slip', task: 0, days: Number.NaN }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'slip', task: 0, days: MAX_TASK_DAYS + 1 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'wait', task: 0, days: 0 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'wait', task: 0, days: -2 }])).toEqual({ error: 'bad-change' });
  });

  it('a task cannot block itself, and a blocker must be in the plan', () => {
    expect(err([{ kind: 'block', task: 0, by: 0 }])).toEqual({ error: 'bad-change' });
    expect(err([{ kind: 'block', task: 0, by: 40 }])).toEqual({ error: 'bad-change' });
  });

  it('a blocker that closes a loop is a cycle', () => {
    expect(err([{ kind: 'block', task: 0, by: 2 }])).toEqual({ error: 'cycle' }); // FIX-3 already waits for FIX-1
  });

  it('removing the milestone is named', () => {
    expect(err([{ kind: 'remove', task: 2 }])).toEqual({ error: 'bad-milestone' });
  });

  it('says there is no room when the padded task list is full', () => {
    const tasks: Task[] = Array.from({ length: MAX_TASKS }, (_, idx) => ({ idx, durationDays: 1, assignee: 0, active: 1 }));
    expect(runWhatIf(tasks, [], 1, [{ kind: 'wait', task: 1, days: 2 }])).toEqual({ error: 'no-room' });
  });

  it('says there is no room when the padded edge list is full', () => {
    const tasks: Task[] = Array.from({ length: MAX_TASKS }, (_, idx) => ({ idx, durationDays: 1, assignee: 0, active: idx < 62 ? 1 : 0 }));
    const edges: Edge[] = [];
    for (let a = 0; a < 62 && edges.length < MAX_EDGES; a++)
      for (let b = a + 1; b < 62 && edges.length < MAX_EDGES; b++) edges.push({ from: a, to: b, active: 1 });
    expect(edges).toHaveLength(MAX_EDGES);
    expect(runWhatIf(tasks, edges, 61, [])).toMatchObject({ before: { parallelDays: 3 } });
    expect(runWhatIf(tasks, edges, 61, [{ kind: 'wait', task: 5, days: 2 }])).toEqual({ error: 'no-room' });
    expect(runWhatIf(tasks, edges, 61, [{ kind: 'block', task: 0, by: 61 }])).toEqual({ error: 'no-room' });
    // An edge that is already there needs no room.
    expect(runWhatIf(tasks, edges, 61, [{ kind: 'block', task: 1, by: 0 }])).toMatchObject({ after: { parallelDays: 3 } });
  });

  it('a plan that was already broken is reported as it is', () => {
    const t: Task[] = [{ idx: 0, durationDays: 1, assignee: 0, active: 1 }, { idx: 1, durationDays: 1, assignee: 0, active: 1 }];
    const loop: Edge[] = [{ from: 0, to: 1, active: 1 }, { from: 1, to: 0, active: 1 }];
    expect(runWhatIf(t, loop, 1, [])).toEqual({ error: 'cycle' });
  });
});

describe('applyWhatIf: the input is never touched', () => {
  it('returns new lists and leaves the originals byte for byte as they were', () => {
    const g = plan();
    const before = JSON.stringify([g.tasks, g.edges]);
    Object.freeze(g.tasks);
    Object.freeze(g.edges);
    g.tasks.forEach((t) => Object.freeze(t));
    g.edges.forEach((e) => Object.freeze(e));
    const r = applyWhatIf(g.tasks, g.edges, [
      { kind: 'slip', task: 0, days: 2 },
      { kind: 'remove', task: 1 },
      { kind: 'wait', task: 2, days: 3 },
    ]);
    if ('error' in r) throw new Error(r.error);
    expect(JSON.stringify([g.tasks, g.edges])).toBe(before);
    expect(r.tasks).toHaveLength(MAX_TASKS);
    expect(r.edges).toHaveLength(MAX_EDGES);
  });

  it('keeps the padded lists the same length, so the result is still a valid plan', () => {
    const g = plan();
    const r = applyWhatIf(g.tasks, g.edges, [{ kind: 'wait', task: 0, days: 2 }, { kind: 'block', task: 1, by: 0 }]);
    if ('error' in r) throw new Error(r.error);
    expect(r.tasks.map((t) => t.idx)).toEqual(g.tasks.map((t) => t.idx));
    expect(r.tasks.filter((t) => t.active === 1)).toHaveLength(4);
    expect(r.edges.filter((e) => e.active === 1)).toHaveLength(4);
  });

  it('puts a new wait at the end of the list, away from the slots of tasks that were removed', () => {
    const g = plan();
    const r = applyWhatIf(g.tasks, g.edges, [{ kind: 'remove', task: 0 }, { kind: 'wait', task: 1, days: 2 }]);
    if ('error' in r) throw new Error(r.error);
    expect(r.tasks[0]?.active).toBe(0);
    expect(r.tasks[MAX_TASKS - 1]).toMatchObject({ active: 1, durationDays: 2, assignee: 0 });
  });
});

// ---- over random plans ---------------------------------------------------------------------------------

interface Case {
  issues: IssueInput[];
  pick: number;
  other: number;
  days: number;
}

/** A random plan: issue i can only block issues with a higher number, so there is no cycle. The last issue is the milestone. */
const caseArb: fc.Arbitrary<Case> = fc.integer({ min: 2, max: 14 }).chain((n) =>
  fc.record({
    rows: fc.array(fc.record({ d: fc.integer({ min: 0, max: 15 }), who: fc.integer({ min: 0, max: 3 }) }), { minLength: n, maxLength: n }),
    raw: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 30 }),
    pick: fc.nat(n - 1),
    other: fc.nat(n - 1),
    days: fc.integer({ min: 1, max: 20 }),
  }).map(({ rows, raw, pick, other, days }) => ({
    issues: rows.map((row, i) => ({
      key: `T-${i}`,
      remainingDays: row.d,
      assignee: row.who === 0 ? null : `p${row.who}`,
      blocks: raw.filter(([a, b]) => a === i && b > i).map(([, b]) => `T-${b}`),
    })),
    pick,
    other,
    days,
  })),
);

function figures(c: Case, changes: WhatIfChange[]) {
  const g = buildGraph(c.issues, `T-${c.issues.length - 1}`);
  if ('error' in g) throw new Error(g.error);
  return runWhatIf(g.tasks, g.edges, g.milestoneIdx, changes);
}

describe('runWhatIf: properties over random plans', () => {
  it('no change, no difference', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const r = figures(c, []);
        if ('error' in r) throw new Error(r.error);
        expect(r.after).toEqual(r.before);
      }),
    );
  });

  it('a slip never shortens the finish, and an early finish never lengthens it', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const late = figures(c, [{ kind: 'slip', task: c.pick, days: c.days }]);
        const soon = figures(c, [{ kind: 'slip', task: c.pick, days: -c.days }]);
        if ('error' in late || 'error' in soon) throw new Error('unexpected error');
        expect(late.after.parallelDays).toBeGreaterThanOrEqual(late.before.parallelDays);
        expect(soon.after.parallelDays).toBeLessThanOrEqual(soon.before.parallelDays);
        // The staffed figure is one feasible schedule, never below the parallel one (staffing.ts).
        expect(late.after.staffedDays).toBeGreaterThanOrEqual(late.after.parallelDays);
      }),
    );
  });

  it('a slip by N and then by minus N is the plan as it was', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        // Going up first is never clamped here: durations are at most 15 and N at most 20.
        const r = figures(c, [{ kind: 'slip', task: c.pick, days: c.days }, { kind: 'slip', task: c.pick, days: -c.days }]);
        if ('error' in r) throw new Error(r.error);
        expect(r.after).toEqual(r.before);
      }),
    );
  });

  it('removing a task never lengthens the precedence finish (unless it was the milestone)', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const r = figures(c, [{ kind: 'remove', task: c.pick }]);
        if (c.pick === c.issues.length - 1) {
          expect(r).toEqual({ error: 'bad-milestone' });
        } else {
          if ('error' in r) throw new Error(r.error);
          expect(r.after.parallelDays).toBeLessThanOrEqual(r.before.parallelDays);
        }
      }),
    );
  });

  it('an outside wait never shortens the finish', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const r = figures(c, [{ kind: 'wait', task: c.pick, days: c.days }]);
        if ('error' in r) throw new Error(r.error);
        expect(r.after.parallelDays).toBeGreaterThanOrEqual(r.before.parallelDays);
      }),
    );
  });

  it('a new blocker either closes a loop (named) or never shortens the finish', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        fc.pre(c.pick !== c.other);
        const r = figures(c, [{ kind: 'block', task: c.pick, by: c.other }]);
        if ('error' in r) expect(r.error).toBe('cycle');
        else expect(r.after.parallelDays).toBeGreaterThanOrEqual(r.before.parallelDays);
      }),
    );
  });

  it('the step is always the smallest rung that covers the finish', async () => {
    await fc.assert(
      fc.property(caseArb, (c) => {
        const r = figures(c, [{ kind: 'slip', task: c.pick, days: c.days }]);
        if ('error' in r) throw new Error(r.error);
        for (const f of [r.before, r.after]) {
          expect(f.step).toBe(pickBound(f.parallelDays, LADDER_DAYS));
          expect(f.staffedStep).toBe(pickBound(f.staffedDays, LADDER_DAYS));
        }
      }),
    );
  });
});
