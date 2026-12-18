// P1 item 3: what a staffing-aware circuit would take beyond today's witness (design-doc §12.4, notes p1-staffing-bound).
// `staffedWitnessProblems` is the reference for the circuit's constraints written in TypeScript. The planner's output
// must satisfy it, and each way of breaking one rule must be named. Nothing here changes the circuit or a proof.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { planStaffed } from '../../packages/core/src/schedule/staffing';
import type { StaffedPlan } from '../../packages/core/src/schedule/staffing';
import { staffedWitnessProblems, staffingWitness } from '../../packages/core/src/schedule/staffing-witness';
import type { StaffedWitnessInput } from '../../packages/core/src/schedule/staffing-witness';
import type { Edge, Task } from '../../packages/core/src/types/schedule';

const task = (idx: number, durationDays: number, assignee = 0, active: 0 | 1 = 1): Task => ({ idx, durationDays, assignee, active });
const edge = (from: number, to: number): Edge => ({ from, to, active: 1 });

function planOf(tasks: Task[], edges: Edge[], m: number): StaffedPlan {
  const p = planStaffed(tasks, edges, m);
  if ('error' in p) throw new Error(p.error);
  return p;
}

/** Two people, a shared milestone: person 1 does tasks 0 and 1, person 2 does task 2, nobody owns task 3 (the milestone). */
const tasks = [task(0, 3, 1), task(1, 2, 1), task(2, 4, 2), task(3, 1), task(4, 0, 0, 0)];
const edges = [edge(0, 3), edge(1, 3), edge(2, 3)];

function input(): StaffedWitnessInput {
  const plan = planOf(tasks, edges, 3);
  const w = staffingWitness(tasks, plan);
  return { tasks, edges, milestoneIdx: 3, boundDays: 6, finish: [...plan.finish], perm: w.perm };
}

describe('staffingWitness', () => {
  it('lists every task once, grouped by person and in the order each person does them', () => {
    const w = staffingWitness(tasks, planOf(tasks, edges, 3));
    expect([...w.perm].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    const people = w.perm.map((i) => tasks[i]?.assignee);
    expect(people).toEqual([...people].sort((a, b) => (a ?? 0) - (b ?? 0)));
    const plan = planOf(tasks, edges, 3);
    const mine = w.perm.filter((i) => tasks[i]?.assignee === 1).map((i) => plan.start[i]);
    expect(mine).toEqual([...mine].sort((a, b) => (a ?? 0) - (b ?? 0)));
  });

  it('is accepted by the reference check (no rule broken)', () => {
    expect(staffedWitnessProblems(input())).toEqual([]);
  });
});

describe('staffedWitnessProblems: each rule on its own', () => {
  it('names a list that is not a permutation of the tasks', () => {
    const i = input();
    expect(staffedWitnessProblems({ ...i, perm: [0, 0, 2, 3, 4] })).toContain('perm');
    expect(staffedWitnessProblems({ ...i, perm: [0, 1, 2, 3, 9] })).toContain('perm');
    expect(staffedWitnessProblems({ ...i, perm: [0, 1, 2, 3] })).toContain('perm');
  });

  it('names people who are not grouped together', () => {
    const i = input();
    const ungrouped = [...i.perm];
    // swap a person-2 task in front of a person-1 task: the person numbers go down, so the groups are not in order
    const a = ungrouped.findIndex((t) => tasks[t]?.assignee === 1);
    const b = ungrouped.findIndex((t) => tasks[t]?.assignee === 2);
    [ungrouped[a], ungrouped[b]] = [ungrouped[b] as number, ungrouped[a] as number];
    expect(staffedWitnessProblems({ ...i, perm: ungrouped })).toContain('grouped');
  });

  it('names one person on two tasks at once', () => {
    const i = input();
    const overlap = [...i.finish];
    overlap[1] = overlap[0] as number; // person 1's second task now ends when the first one does
    expect(staffedWitnessProblems({ ...i, finish: overlap })).toContain('one-at-a-time');
  });

  it('does not mind two tasks at once when nobody is assigned', () => {
    const open = tasks.map((t) => ({ ...t, assignee: 0 }));
    const plan = planOf(open, edges, 3);
    const w = staffingWitness(open, plan);
    expect(staffedWitnessProblems({ tasks: open, edges, milestoneIdx: 3, boundDays: 5, finish: [...plan.finish], perm: w.perm })).toEqual([]);
  });

  it('names a task that starts before its blocker ends', () => {
    const i = input();
    const early = [...i.finish];
    early[3] = (early[2] as number) - 1; // the milestone ends before task 2 does
    expect(staffedWitnessProblems({ ...i, finish: early })).toContain('edge');
  });

  it('names a milestone later than the bound', () => {
    expect(staffedWitnessProblems({ ...input(), boundDays: 5 })).toContain('bound');
  });

  it('names values outside the circuit sizes: a finish that does not fit 16 bits, a person number above 127', () => {
    const i = input();
    expect(staffedWitnessProblems({ ...i, finish: i.finish.map((f, k) => (k === 4 ? 70_000 : f)) })).toContain('range');
    const many = tasks.map((t) => (t.idx === 2 ? { ...t, assignee: 128 } : t));
    expect(staffedWitnessProblems({ ...i, tasks: many })).toContain('range');
  });
});

describe('staffingWitness: properties', () => {
  const caseArb = fc.integer({ min: 2, max: 12 }).chain((n) =>
    fc.record({
      rows: fc.array(fc.record({ d: fc.integer({ min: 0, max: 12 }), who: fc.integer({ min: 0, max: 3 }) }), { minLength: n, maxLength: n }),
      raw: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 30 }),
      pad: fc.integer({ min: 0, max: 3 }),
    }),
  );

  it('the planner and the witness always satisfy the reference check, at the plan\'s own finish as the bound', async () => {
    await fc.assert(
      fc.property(caseArb, ({ rows, raw, pad }) => {
        const n = rows.length;
        const ts: Task[] = [...rows.map((r, i) => task(i, r.d, r.who)), ...Array.from({ length: pad }, (_, k) => task(n + k, 0, 0, 0))];
        const seen = new Set<string>();
        const es: Edge[] = [];
        for (const [x, y] of raw) {
          const [a, b] = x < y ? [x, y] : [y, x];
          if (a === b || seen.has(`${a}:${b}`)) continue;
          seen.add(`${a}:${b}`);
          es.push(edge(a, b));
        }
        const plan = planOf(ts, es, n - 1);
        const w = staffingWitness(ts, plan);
        expect(staffedWitnessProblems({ tasks: ts, edges: es, milestoneIdx: n - 1, boundDays: plan.milestoneFinish, finish: [...plan.finish], perm: w.perm })).toEqual([]);
        expect(staffedWitnessProblems({ tasks: ts, edges: es, milestoneIdx: n - 1, boundDays: plan.milestoneFinish - 1, finish: [...plan.finish], perm: w.perm })).toContain('bound');
      }),
    );
  });
});
