// Types for scripts/ceremony/dry-run.mjs, so the tests can import it under strict TypeScript.
import type { InstallResult } from './install.mjs';
import type { Transcript } from './transcript.mjs';

export const REHEARSAL_POLICY: Readonly<{ minContributors: number; minBeaconIterationsExp: number }>;
export const REHEARSAL_NAMES: readonly string[];

export interface DryRunResult {
  /** The circuit rehearsed (scripts/circuits.mjs). */
  circuit: 'parallel' | 'staffed';
  /** The ceremony folder: ceremony.json, circuit.r1cs, circuit_NNNN.zkey, vkey.json, attestations. */
  dir: string;
  /** One folder per simulated contributor: what they were sent, plus what they added. */
  outboxes: string[];
  /** The compile output (the r1cs and wasm of one compile run). */
  compiled: string;
  /** The scratch copy of the app's pinned files that the switch was rehearsed on. */
  app: string;
  installed: InstallResult;
  wasm: string;
  r1cs: string;
  /** The final key of the rehearsal. Never ship it. */
  zkey: string;
  vkey: string;
  ptau: string;
  circuitId: string | undefined;
  transcript: Transcript;
  timings: Record<string, number>;
}

export function runDryRun(options?: {
  root?: string;
  /** Relative to the repository root and inside circuits/build/. The folder is deleted first. */
  outDir?: string;
  production?: boolean;
  /** Default: the circuit the app ships (BOUND_CIRCUIT). */
  circuit?: 'parallel' | 'staffed';
  log?: (line: string) => void;
}): Promise<DryRunResult>;
