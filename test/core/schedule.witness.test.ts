import { describe, expect, it } from 'vitest';
import { BIG, LADDER_DAYS, MAX_EDGES, MAX_TASKS } from '../../packages/core/src/config';
import { buildGraph } from '../../packages/core/src/schedule/graph';
import { pickBound } from '../../packages/core/src/schedule/ladder';
import { planSchedule } from '../../packages/core/src/schedule/plan';
import { buildWitness, commit, commitmentPreimage } from '../../packages/core/src/schedule/witness';
import type { CircuitInput } from '../../packages/core/src/schedule/witness';
import type { ScheduleSnapshot } from '../../packages/core/src/types/schedule';

// Supplier plan from content.md §3.4 in miniature: A and B feed C, C feeds the milestone M.
const graph = buildGraph(
  [
    { key: 'A', remainingDays: 2, blocks: ['C'] },
    { key: 'B', remainingDays: 3, blocks: ['C'] },
    { key: 'C', remainingDays: null, blocks: ['M'] },
    { key: 'M', remainingDays: 1.2, blocks: [] },
  ],
  'M',
);
if ('error' in graph) throw new Error('fixture graph failed');
const plan = planSchedule(graph.tasks, graph.edges, graph.milestoneIdx);
if ('error' in plan) throw new Error('fixture plan failed');
// longest path B(3) -> C(default 3) -> M(2) = 8 working days, so the ladder rung is 10
const bound = pickBound(plan.finish[graph.milestoneIdx] ?? 0, LADDER_DAYS);
if (bound === 'beyond') throw new Error('fixture beyond ladder');

const SALT = 123456789012345678901234567890n;
const REF = 987654321n;

const snapshot: ScheduleSnapshot = {
  id: 'snap-1',
  milestoneIdx: graph.milestoneIdx,
  tasks: graph.tasks,
  edges: graph.edges,
  commitment: '4242',
  logSeq: 0,
};

describe('commitmentPreimage (D-31 order)', () => {
  const pre = commitmentPreimage(SALT, REF, graph.milestoneIdx, graph.tasks, graph.edges);

  it('is salt, milestoneRef, milestoneIdx, then task fields, then edge fields', () => {
    expect(pre.slice(0, 3)).toEqual([SALT, REF, 3n]);
    expect(pre).toHaveLength(3 + 2 * MAX_TASKS + 3 * MAX_EDGES);
    // tasks: (duration, active) per task, in task order; durations 2, 3, 3 (default), 2 (1.2 rounded up)
    expect(pre.slice(3, 11)).toEqual([2n, 1n, 3n, 1n, 3n, 1n, 2n, 1n]);
    expect(pre.slice(11, 3 + 2 * MAX_TASKS).every((v) => v === 0n)).toBe(true); // padding rows
    // edges: (from, to, active) per edge, in edge order: A->C, B->C, C->M, then padding
    const e = 3 + 2 * MAX_TASKS;
    expect(pre.slice(e, e + 9)).toEqual([0n, 2n, 1n, 1n, 2n, 1n, 2n, 3n, 1n]);
    expect(pre.slice(e + 9).every((v) => v === 0n)).toBe(true);
  });

  it('matches the value order of the circuit input arrays', () => {
    const input = buildWitness(snapshot, plan.finish, SALT, REF, bound);
    const values: string[] = [];
    for (let i = 0; i < MAX_TASKS; i++) values.push(input.duration[i] as string, input.active[i] as string);
    for (let e = 0; e < MAX_EDGES; e++) values.push(input.edgeFrom[e] as string, input.edgeTo[e] as string, input.edgeActive[e] as string);
    expect(pre.slice(3).map(String)).toEqual(values);
    expect(pre[0]?.toString()).toBe(input.salt);
    expect(pre[1]?.toString()).toBe(input.milestoneRef);
    expect(pre[2]?.toString()).toBe(input.milestoneIdx);
  });

  it('changes when the milestone, its index, or any task or edge changes', () => {
    const base = pre.join(',');
    expect(commitmentPreimage(SALT, REF + 1n, 3, graph.tasks, graph.edges).join(',')).not.toBe(base);
    expect(commitmentPreimage(SALT, REF, 2, graph.tasks, graph.edges).join(',')).not.toBe(base);
    const tasks = graph.tasks.map((t, i) => (i === 0 ? { ...t, durationDays: 9 } : t));
    expect(commitmentPreimage(SALT, REF, 3, tasks, graph.edges).join(',')).not.toBe(base);
    const edges = graph.edges.map((e, i) => (i === 0 ? { ...e, to: 3 } : e));
    expect(commitmentPreimage(SALT, REF, 3, graph.tasks, edges).join(',')).not.toBe(base);
  });
});

describe('commit', () => {
  it('hashes exactly the preimage with the injected chain', () => {
    let seen: bigint[] = [];
    const out = commit(
      (v) => {
        seen = v;
        return 77n;
      },
      SALT,
      REF,
      graph.milestoneIdx,
      graph.tasks,
      graph.edges,
    );
    expect(out).toBe(77n);
    expect(seen).toEqual(commitmentPreimage(SALT, REF, graph.milestoneIdx, graph.tasks, graph.edges));
  });
});

/** The circuit's constraint groups 2 to 5, restated in plain arithmetic (spikes/u02-proof/circuits/schedule.circom). */
function satisfiesCircuit(i: CircuitInput): boolean {
  const n = (s: string): number => Number(s);
  const m = n(i.milestoneIdx);
  for (let t = 0; t < MAX_TASKS; t++) {
    const d = n(i.duration[t] as string);
    const f = n(i.finish[t] as string);
    const a = n(i.active[t] as string);
    if (a !== 0 && a !== 1) return false;
    if (d >= 2 ** 16 || f >= 2 ** 16) return false;
    if (f < d * a) return false;
  }
  for (let e = 0; e < MAX_EDGES; e++) {
    const from = n(i.edgeFrom[e] as string);
    const to = n(i.edgeTo[e] as string);
    const a = n(i.edgeActive[e] as string);
    if (a !== 0 && a !== 1) return false;
    if (from >= MAX_TASKS || to >= MAX_TASKS) return false;
    const fu = n(i.finish[from] as string);
    const fv = n(i.finish[to] as string);
    const dv = n(i.duration[to] as string);
    if (fv + (1 - a) * BIG < fu + dv) return false;
  }
  return n(i.finish[m] as string) <= n(i.boundDays) && n(i.active[m] as string) === 1;
}

describe('buildWitness', () => {
  const input = buildWitness(snapshot, plan.finish, SALT, REF, bound);

  it('has exactly the circuit input signals, every value a decimal string', () => {
    expect(Object.keys(input).sort()).toEqual(
      [
        'active', 'boundDays', 'commitment', 'duration', 'edgeActive', 'edgeFrom', 'edgeTo',
        'finish', 'milestoneIdx', 'milestoneRef', 'salt',
      ].sort(),
    );
    const arrays = { duration: MAX_TASKS, active: MAX_TASKS, finish: MAX_TASKS, edgeFrom: MAX_EDGES, edgeTo: MAX_EDGES, edgeActive: MAX_EDGES };
    for (const [key, len] of Object.entries(arrays)) {
      const arr = input[key as keyof typeof arrays];
      expect(arr).toHaveLength(len);
      expect(arr.every((v) => /^\d+$/.test(v))).toBe(true);
    }
    for (const key of ['commitment', 'milestoneRef', 'milestoneIdx', 'boundDays', 'salt'] as const) {
      expect(input[key]).toMatch(/^\d+$/);
    }
  });

  it('carries the public inputs and the salt', () => {
    expect(input.commitment).toBe('4242');
    expect(input.milestoneRef).toBe(REF.toString());
    expect(input.milestoneIdx).toBe('3');
    expect(input.boundDays).toBe('10');
    expect(input.salt).toBe(SALT.toString());
  });

  it('satisfies the circuit constraints for the planned finish times and the ladder bound', () => {
    expect(satisfiesCircuit(input)).toBe(true);
  });

  it('would not satisfy them with a bound below the finish time, or with finish times that are too small', () => {
    expect(satisfiesCircuit(buildWitness(snapshot, plan.finish, SALT, REF, 7))).toBe(false);
    const short = plan.finish.map((f, i) => (i === 2 ? f - 1 : f));
    expect(satisfiesCircuit(buildWitness(snapshot, short, SALT, REF, bound))).toBe(false);
  });

  it('refuses sizes that are not the circuit sizes', () => {
    expect(() => buildWitness(snapshot, plan.finish.slice(1), SALT, REF, bound)).toThrow(RangeError);
    expect(() => buildWitness({ ...snapshot, tasks: snapshot.tasks.slice(1) }, plan.finish, SALT, REF, bound)).toThrow(RangeError);
    expect(() => buildWitness({ ...snapshot, edges: snapshot.edges.slice(1) }, plan.finish, SALT, REF, bound)).toThrow(RangeError);
  });
});
