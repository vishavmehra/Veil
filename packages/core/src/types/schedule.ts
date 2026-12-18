// technical-doc §3.6: Schedule.
import type { Head, InclusionProof } from './log';

/** technical-doc §3.6 */
export interface Task {
  idx: number; // position in the padded list
  durationDays: number; // remaining working days, integer 0..365
  assignee: number; // small integer id, 0 = unassigned (P1)
  active: 0 | 1; // 0 for padding rows
}

/** Which schedule-bound circuit a commitment and proof are for (P1 item 3): precedence only, or with staffing. */
export type BoundCircuit = 'parallel' | 'staffed';

/** technical-doc §3.6 */
export interface Edge {
  from: number;
  to: number;
  active: 0 | 1;
}

/** technical-doc §3.6 */
export interface ScheduleSnapshot {
  id: string;
  milestoneIdx: number;
  tasks: Task[]; // length MAX_TASKS
  edges: Edge[]; // length MAX_EDGES
  commitment: string; // Poseidon commitment to tasks and edges with a salt
  logSeq: number; // position of the snapshot leaf in the witness log
}

/** technical-doc §3.6 */
export interface BoundProof {
  id: string;
  circuitId: string; // hash of the verification key
  head: Head; // head that includes the snapshot leaf
  snapshotLeaf: InclusionProof;
  commitment: string;
  boundDays: number; // a ladder value
  proof: unknown; // snarkjs proof object
  publicSignals: string[];
}
