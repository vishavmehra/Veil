// Witness inputs for the 8-task / 16-edge test instance. Field names are exactly the circuit's input signal
// names (circuits/schedule_bound.circom); the commitment is computed with poseidon-lite, so a passing valid
// witness also proves that the JavaScript chain and the circuit's Poseidon chain agree.
import { poseidon16 } from 'poseidon-lite';

export const N_TASKS = 8;
export const N_EDGES = 16;

export interface ScheduleInput {
  commitment: string;
  milestoneRef: string;
  milestoneIdx: number;
  boundDays: number;
  duration: number[];
  active: number[];
  edgeFrom: number[];
  edgeTo: number[];
  edgeActive: number[];
  finish: number[];
  salt: string;
}

/** Same chain as PoseidonChain in the circuit: h0 = salt; h = Poseidon16(h, block of 15), last block zero-padded. */
export function commitmentOf(x: ScheduleInput): string {
  const values: bigint[] = [BigInt(x.milestoneRef), BigInt(x.milestoneIdx)];
  x.duration.forEach((d, i) => values.push(BigInt(d), BigInt(x.active[i] ?? 0)));
  x.edgeFrom.forEach((f, e) => values.push(BigInt(f), BigInt(x.edgeTo[e] ?? 0), BigInt(x.edgeActive[e] ?? 0)));
  let h = BigInt(x.salt);
  for (let k = 0; k * 15 < values.length; k++) {
    const block = values.slice(15 * k, 15 * k + 15);
    while (block.length < 15) block.push(0n);
    h = poseidon16([h, ...block]);
  }
  return h.toString();
}

/** Copy of `x` with `change` applied, and the commitment recomputed so that group 1 still holds. */
export function recommitted(x: ScheduleInput, change: Partial<ScheduleInput>): ScheduleInput {
  const y = { ...structuredClone(x), ...structuredClone(change) };
  y.commitment = commitmentOf(y);
  return y;
}

/**
 * Tasks 0..5 active, 6..7 padding. Ten active edges, six padding edges (0 -> 0, inactive).
 * `finish` is the longest-path finish time; `boundDays` equals the milestone's finish (tight).
 */
export function validInput(): ScheduleInput {
  const duration = [3, 2, 4, 1, 5, 2, 0, 0];
  const active = [1, 1, 1, 1, 1, 1, 0, 0];
  const real: [number, number][] = [
    [0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [1, 4], [2, 5], [4, 5], [0, 3], [3, 5],
  ];
  const edgeFrom = Array.from({ length: N_EDGES }, (_, e) => real[e]?.[0] ?? 0);
  const edgeTo = Array.from({ length: N_EDGES }, (_, e) => real[e]?.[1] ?? 0);
  const edgeActive = Array.from({ length: N_EDGES }, (_, e) => (e < real.length ? 1 : 0));

  const finish = Array(N_TASKS).fill(0) as number[];
  for (let v = 0; v < N_TASKS; v++) {
    const preds = real.filter(([, to]) => to === v).map(([from]) => finish[from] ?? 0);
    finish[v] = (duration[v] ?? 0) * (active[v] ?? 0) + Math.max(0, ...preds);
  }
  const milestoneIdx = 5;
  const x: ScheduleInput = {
    commitment: '0',
    milestoneRef: (2n ** 247n + 12345n).toString(), // stands in for SHA-256(milestone key) truncated to 248 bits
    milestoneIdx,
    boundDays: finish[milestoneIdx] ?? 0,
    duration,
    active,
    edgeFrom,
    edgeTo,
    edgeActive,
    finish,
    salt: BigInt('0x' + 'ab'.repeat(31)).toString(),
  };
  x.commitment = commitmentOf(x);
  return x;
}
