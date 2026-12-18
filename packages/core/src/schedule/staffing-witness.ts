// P1 item 3: what the staffing-aware circuit (circuits/schedule_bound_staffed.circom) takes beyond the parallel witness,
// and a reference for its rules: `staffedWitnessProblems` and the circuit agree (test/circuits/schedule_staffed.draft.test.ts).
// The list is used by bound-circuit.ts when BOUND_CIRCUIT is 'staffed'.
//
// The idea: the prover lists the tasks once, grouped by person and in the order each person does them (`perm`). The circuit
// checks that the list is a permutation of the tasks, that people are grouped, and that within one person's group each task
// starts after the previous one ended: the same inequality an edge has (`finish[v] >= finish[u] + duration[v]`).
import { BIG, DURATION_BITS, PERSON_BITS } from '../config';
import type { Edge, Task } from '../types/schedule';
import type { StaffedPlan } from './staffing';

const VALUE_BITS = DURATION_BITS; // duration, finish and bound, as in group 2 of both circuits

export type WitnessProblem = 'range' | 'perm' | 'grouped' | 'one-at-a-time' | 'edge' | 'bound';

export interface StaffedWitnessInput {
  tasks: readonly Task[];
  edges: readonly Edge[];
  milestoneIdx: number;
  boundDays: number;
  /** Per task, the day it ends: `StaffedPlan.finish`. */
  finish: readonly number[];
  /** Task indices, one per position: grouped by person, each person's tasks in the order they are done. */
  perm: readonly number[];
}

/**
 * `perm` for a plan: people in rising order (0 first), each person's tasks in the order the planner placed them. Padding
 * rows come after the placed tasks of their person, by index. Placement order is chronological for one person, so the
 * circuit's neighbour rule holds, and it also puts a zero-day task where it does not break a blocker.
 */
export function staffingWitness(tasks: readonly Task[], plan: StaffedPlan): { perm: number[] } {
  const who = (i: number): number => tasks[i]?.assignee ?? 0;
  const rank = new Map(plan.order.map((task, k) => [task, k]));
  const at = (i: number): number => rank.get(i) ?? plan.order.length + i;
  const perm = tasks.map((_, i) => i);
  perm.sort((a, b) => who(a) - who(b) || at(a) - at(b));
  return { perm };
}

const fits = (v: number, bits: number): boolean => Number.isInteger(v) && v >= 0 && v < 2 ** bits;

/**
 * The staffing rules, and the precedence and bound rules they sit beside (groups 2 to 4 of the existing circuit),
 * written the way the circuit would write them. Returns the names of the rules that fail; [] means a prover would succeed.
 * The commitment (group 1) and the milestone-active rule (group 5) are not repeated here.
 */
export function staffedWitnessProblems(input: StaffedWitnessInput): WitnessProblem[] {
  const { tasks, edges, finish, perm, milestoneIdx, boundDays } = input;
  const n = tasks.length;
  const found = new Set<WitnessProblem>();
  const fin = (i: number): number => finish[i] ?? 0;
  const dur = (i: number): number => tasks[i]?.durationDays ?? 0;

  if (finish.length !== n || !fits(boundDays, VALUE_BITS)) found.add('range');
  tasks.forEach((t, i) => {
    const ok = fits(t.durationDays, VALUE_BITS) && fits(fin(i), VALUE_BITS) && fits(t.assignee, PERSON_BITS);
    if (!ok || fin(i) < t.durationDays * t.active) found.add('range');
  });

  for (const e of edges) {
    if (!Number.isInteger(e.from) || !Number.isInteger(e.to) || e.from < 0 || e.to < 0 || e.from >= n || e.to >= n) found.add('edge');
    else if (fin(e.to) + (1 - e.active) * BIG < fin(e.from) + dur(e.to)) found.add('edge');
  }
  if (!(fin(milestoneIdx) <= boundDays)) found.add('bound');

  const isPermutation = perm.length === n && new Set(perm).size === n && perm.every((i) => Number.isInteger(i) && i >= 0 && i < n);
  if (!isPermutation) found.add('perm');
  else {
    for (let k = 0; k + 1 < n; k++) {
      const a = perm[k] as number;
      const b = perm[k + 1] as number;
      const [pa, pb] = [tasks[a]?.assignee ?? 0, tasks[b]?.assignee ?? 0];
      if (pa > pb) found.add('grouped');
      const same = pa === pb && pa !== 0;
      if (fin(b) + (same ? 0 : BIG) < fin(a) + dur(b)) found.add('one-at-a-time');
    }
  }
  return [...found];
}
