// P1 item 3: the plan and the circuit input for each schedule-bound circuit. 'parallel' is circuits/schedule_bound.circom
// (precedence only); 'staffed' is circuits/schedule_bound_staffed.circom (and no person on two tasks at once). Which one a
// build proves with is BOUND_CIRCUIT in config.ts; the commitment for each is `commit(..., circuit)` in witness.ts.
import { MAX_TASKS, PERSON_BITS } from '../config';
import type { BoundCircuit, Edge, ScheduleSnapshot, Task } from '../types/schedule';
import { planSchedule } from './plan';
import type { PlanError } from './plan';
import { planStaffed } from './staffing';
import { staffingWitness } from './staffing-witness';
import { buildWitness } from './witness';
import type { CircuitInput } from './witness';

/** The staffed circuit's input: the parallel one plus the person on each task and the task list grouped by person. */
export interface StaffedCircuitInput extends CircuitInput {
  assignee: string[];
  perm: string[];
}

/** Per task, the day it ends; for the staffed circuit also the list `perm` (staffing-witness.ts). */
export interface BoundPlan {
  finish: number[];
  perm?: number[];
}

/** The plan a proof for `circuit` uses. Its `finish[milestoneIdx]` picks the ladder step. */
export function boundPlan(
  circuit: BoundCircuit,
  tasks: readonly Task[],
  edges: readonly Edge[],
  milestoneIdx: number,
): BoundPlan | { error: PlanError } {
  switch (circuit) {
    case 'parallel': {
      const plan = planSchedule(tasks, edges, milestoneIdx);
      return 'error' in plan ? plan : { finish: plan.finish };
    }
    case 'staffed': {
      const plan = planStaffed(tasks, edges, milestoneIdx);
      return 'error' in plan ? plan : { finish: plan.finish, perm: staffingWitness(tasks, plan).perm };
    }
    default: {
      const never: never = circuit;
      throw new Error(`unknown circuit ${String(never)}`);
    }
  }
}

const dec = (xs: readonly number[]): string[] => xs.map((x) => BigInt(x).toString());

/**
 * The circuit input for `circuit`. Throws RangeError on a programming error: a staffed plan without a list of MAX_TASKS
 * rows, or a person number the circuit cannot hold (buildGraph numbers at most MAX_TASKS people, so this cannot happen).
 */
export function boundWitness(
  circuit: BoundCircuit,
  snapshot: ScheduleSnapshot,
  plan: BoundPlan,
  salt: bigint,
  milestoneRef: bigint,
  boundDays: number,
): CircuitInput | StaffedCircuitInput {
  const base = buildWitness(snapshot, plan.finish, salt, milestoneRef, boundDays);
  if (circuit === 'parallel') return base;
  const { perm } = plan;
  if (perm === undefined || perm.length !== MAX_TASKS) throw new RangeError(`witness: expected a list of ${MAX_TASKS} tasks`);
  const assignee = snapshot.tasks.map((t) => t.assignee);
  if (!assignee.every((a) => Number.isInteger(a) && a >= 0 && a < 2 ** PERSON_BITS)) {
    throw new RangeError(`witness: a person number does not fit ${PERSON_BITS} bits`);
  }
  return { ...base, assignee: dec(assignee), perm: dec(perm) };
}
