// technical-doc §5.10 and D-31: the commitment preimage and the circuit input. Layout matches
// spikes/u02-proof/circuits/schedule.circom: PoseidonChain over (salt, values...) with values ordered
// milestoneRef, milestoneIdx, then per task (duration, active), then per edge (from, to, active).
// `idx` is never committed. `assignee` is committed only for the staffed circuit (circuits/schedule_bound_staffed.circom,
// P1 item 3), packed into the duration slot as `duration + 2^16 * assignee`: same length and order, and with nobody
// assigned the same numbers, so the same commitment.
import { DURATION_BITS, MAX_EDGES, MAX_TASKS } from '../config';
import type { BoundCircuit, Edge, ScheduleSnapshot, Task } from '../types/schedule';

/** Exactly the input object of the circuit, every value a decimal string (what snarkjs takes). */
export interface CircuitInput {
  // public
  commitment: string;
  milestoneRef: string;
  milestoneIdx: string;
  boundDays: string;
  // private
  duration: string[];
  active: string[];
  edgeFrom: string[];
  edgeTo: string[];
  edgeActive: string[];
  finish: string[];
  salt: string;
}

/** Poseidon chain from packages/crypto, injected so core stays free of packages. First element is the salt. */
export type PoseidonChain = (preimage: bigint[]) => bigint;

/** 2^DURATION_BITS: the staffed circuit packs the assignee above the 16 bits of the duration. */
const PERSON_SHIFT = 2n ** BigInt(DURATION_BITS);

/** D-31 order: salt, milestoneRef, milestoneIdx, all task fields, all edge fields. `circuit` picks the duration slot. */
export function commitmentPreimage(
  salt: bigint,
  milestoneRef: bigint,
  milestoneIdx: number,
  tasks: readonly Task[],
  edges: readonly Edge[],
  circuit: BoundCircuit = 'parallel',
): bigint[] {
  const out: bigint[] = [salt, milestoneRef, BigInt(milestoneIdx)];
  const person = (t: Task): bigint => (circuit === 'staffed' ? PERSON_SHIFT * BigInt(t.assignee) : 0n);
  for (const t of tasks) out.push(BigInt(t.durationDays) + person(t), BigInt(t.active));
  for (const e of edges) out.push(BigInt(e.from), BigInt(e.to), BigInt(e.active));
  return out;
}

/** The commitment the backend stores and appends as the snapshot leaf (D-31). */
export function commit(
  chain: PoseidonChain,
  salt: bigint,
  milestoneRef: bigint,
  milestoneIdx: number,
  tasks: readonly Task[],
  edges: readonly Edge[],
  circuit: BoundCircuit = 'parallel',
): bigint {
  return chain(commitmentPreimage(salt, milestoneRef, milestoneIdx, tasks, edges, circuit));
}

const dec = (xs: readonly number[]): string[] => xs.map((x) => BigInt(x).toString());

/**
 * `finish` comes from planSchedule and `boundDays` from pickBound (a ladder value, never 'beyond').
 * Throws RangeError when the snapshot or `finish` is not padded to MAX_TASKS / MAX_EDGES: the circuit sizes
 * are fixed, so a wrong length is a programming error, not user input.
 */
export function buildWitness(
  snapshot: ScheduleSnapshot,
  finish: readonly number[],
  salt: bigint,
  milestoneRef: bigint,
  boundDays: number,
): CircuitInput {
  const { tasks, edges } = snapshot;
  if (tasks.length !== MAX_TASKS || edges.length !== MAX_EDGES || finish.length !== MAX_TASKS) {
    throw new RangeError(`witness: expected ${MAX_TASKS} tasks, ${MAX_EDGES} edges and ${MAX_TASKS} finish times`);
  }
  return {
    commitment: BigInt(snapshot.commitment).toString(),
    milestoneRef: milestoneRef.toString(),
    milestoneIdx: BigInt(snapshot.milestoneIdx).toString(),
    boundDays: BigInt(boundDays).toString(),
    duration: dec(tasks.map((t) => t.durationDays)),
    active: dec(tasks.map((t) => t.active)),
    edgeFrom: dec(edges.map((e) => e.from)),
    edgeTo: dec(edges.map((e) => e.to)),
    edgeActive: dec(edges.map((e) => e.active)),
    finish: dec(finish),
    salt: salt.toString(),
  };
}
