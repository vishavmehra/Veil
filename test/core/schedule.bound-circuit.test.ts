// P1 item 3, the staffing-aware bound (circuits/schedule_bound_staffed.circom). Which plan, commitment and witness go
// with which circuit. The staffed circuit commits `duration + 2^16 * assignee` in the slot where the parallel circuit
// commits `duration`, so a plan with nobody assigned has the same commitment under both.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT, MAX_EDGES, MAX_TASKS, PERSON_BITS } from '../../packages/core/src/config';
import { boundPlan, boundWitness } from '../../packages/core/src/schedule/bound-circuit';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import { planStaffed } from '../../packages/core/src/schedule/staffing';
import { staffedWitnessProblems } from '../../packages/core/src/schedule/staffing-witness';
import { buildWitness, commit, commitmentPreimage } from '../../packages/core/src/schedule/witness';
import type { Edge, ScheduleSnapshot, Task } from '../../packages/core/src/types/schedule';

const pad = (live: Omit<Task, 'idx' | 'active'>[]): Task[] =>
  Array.from({ length: MAX_TASKS }, (_, i): Task => {
    const t = live[i];
    return t === undefined ? { idx: i, durationDays: 0, assignee: 0, active: 0 } : { ...t, idx: i, active: 1 };
  });
const padEdges = (pairs: [number, number][]): Edge[] =>
  Array.from({ length: MAX_EDGES }, (_, e): Edge => {
    const p = pairs[e];
    return p === undefined ? { from: 0, to: 0, active: 0 } : { from: p[0], to: p[1], active: 1 };
  });

// One person (1) has two 3-day tasks that both feed the milestone (task 2, nobody): 4 days in parallel, 7 staffed.
const tasks = pad([
  { durationDays: 3, assignee: 1 },
  { durationDays: 3, assignee: 1 },
  { durationDays: 1, assignee: 0 },
]);
const edges = padEdges([
  [0, 2],
  [1, 2],
]);
const SALT = 1234567890123n;
const REF = 98765n;
const sum = (xs: bigint[]): bigint => xs.reduce((a, b) => a * 1_000_003n + b, 0n); // a stand-in chain: order-sensitive

const snapshotOf = (ts: Task[]): ScheduleSnapshot => ({
  id: 'snap-1',
  milestoneIdx: 2,
  tasks: ts,
  edges,
  commitment: commit(sum, SALT, REF, 2, ts, edges, 'staffed').toString(),
  logSeq: 0,
});

describe('config', () => {
  it('ships the parallel circuit until the owner switches (one constant, then npm run stage:prover)', () => {
    expect(['parallel', 'staffed']).toContain(BOUND_CIRCUIT);
  });
  it('person numbers fit the circuit: buildGraph numbers at most MAX_TASKS people', () => {
    expect(2 ** PERSON_BITS).toBeGreaterThan(MAX_TASKS);
  });
});

describe('commitmentPreimage with the staffed packing', () => {
  it('puts duration + 2^16 * assignee where the parallel circuit puts duration; nothing else moves', () => {
    const parallel = commitmentPreimage(SALT, REF, 2, tasks, edges);
    const staffed = commitmentPreimage(SALT, REF, 2, tasks, edges, 'staffed');
    expect(staffed).toHaveLength(parallel.length);
    expect(staffed[3]).toBe(3n + 65_536n); // task 0: 3 days, person 1
    expect(staffed[5]).toBe(3n + 65_536n);
    expect(staffed[7]).toBe(1n); // task 2: nobody
    expect(staffed.filter((v, i) => v !== parallel[i])).toEqual([3n + 65_536n, 3n + 65_536n]);
  });

  it('is the parallel commitment when nobody is assigned, and differs as soon as someone is', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 3, maxLength: 3 }), (days) => {
        const free = pad(days.map((d) => ({ durationDays: d, assignee: 0 })));
        expect(commit(sum, SALT, REF, 2, free, edges, 'staffed')).toBe(commit(sum, SALT, REF, 2, free, edges));
        const named = pad(days.map((d, i) => ({ durationDays: d, assignee: i === 0 ? 1 : 0 })));
        expect(commit(sum, SALT, REF, 2, named, edges, 'staffed')).not.toBe(commit(sum, SALT, REF, 2, named, edges));
      }),
    );
  });
});

describe('boundPlan', () => {
  it('parallel: the precedence-only plan, no list', () => {
    const p = boundPlan('parallel', tasks, edges, 2);
    const base = planSchedule(tasks, edges, 2);
    if ('error' in p || 'error' in base) throw new Error('plan failed');
    expect(p.finish).toEqual(base.finish);
    expect(p.finish[2]).toBe(4);
    expect(p.perm).toBeUndefined();
  });

  it('staffed: the staffed plan and a list the circuit rules accept', () => {
    const p = boundPlan('staffed', tasks, edges, 2);
    const staffed = planStaffed(tasks, edges, 2);
    if ('error' in p || 'error' in staffed) throw new Error('plan failed');
    expect(p.finish).toEqual(staffed.finish);
    expect(p.finish[2]).toBe(7);
    expect(p.perm).toHaveLength(MAX_TASKS);
    const problems = staffedWitnessProblems({ tasks, edges, milestoneIdx: 2, boundDays: 7, finish: p.finish, perm: p.perm ?? [] });
    expect(problems).toEqual([]);
  });

  it('passes a plan error through for both circuits', () => {
    const loop = padEdges([
      [0, 1],
      [1, 0],
      [1, 2],
    ]);
    expect(boundPlan('parallel', tasks, loop, 2)).toEqual({ error: 'cycle' });
    expect(boundPlan('staffed', tasks, loop, 2)).toEqual({ error: 'cycle' });
  });
});

describe('boundWitness', () => {
  it('parallel: exactly buildWitness', () => {
    const snap = { ...snapshotOf(tasks), commitment: '77' };
    const p = boundPlan('parallel', tasks, edges, 2);
    if ('error' in p) throw new Error(p.error);
    expect(boundWitness('parallel', snap, p, SALT, REF, 5)).toEqual(buildWitness(snap, p.finish, SALT, REF, 5));
  });

  it('staffed: buildWitness plus the assignee and the list, as decimal strings', () => {
    const snap = snapshotOf(tasks);
    const p = boundPlan('staffed', tasks, edges, 2);
    if ('error' in p) throw new Error(p.error);
    const w = boundWitness('staffed', snap, p, SALT, REF, 10);
    expect(w).toEqual({
      ...buildWitness(snap, p.finish, SALT, REF, 10),
      assignee: tasks.map((t) => String(t.assignee)),
      perm: (p.perm ?? []).map(String),
    });
  });

  it('refuses a staffed witness without a list of the right length (a programming error)', () => {
    const snap = snapshotOf(tasks);
    const p = boundPlan('staffed', tasks, edges, 2);
    if ('error' in p) throw new Error(p.error);
    expect(() => boundWitness('staffed', snap, { finish: p.finish }, SALT, REF, 10)).toThrow(RangeError);
    expect(() => boundWitness('staffed', snap, { ...p, perm: (p.perm ?? []).slice(1) }, SALT, REF, 10)).toThrow(RangeError);
  });

  it('refuses a person number the circuit cannot hold', () => {
    const many = tasks.map((t, i) => (i === 0 ? { ...t, assignee: 2 ** PERSON_BITS } : t));
    const p = boundPlan('staffed', tasks, edges, 2);
    if ('error' in p) throw new Error(p.error);
    expect(() => boundWitness('staffed', { ...snapshotOf(tasks), tasks: many }, p, SALT, REF, 10)).toThrow(RangeError);
  });
});
