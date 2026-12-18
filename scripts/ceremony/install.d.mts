// Types for scripts/ceremony/install.mjs, so the tests can import it under strict TypeScript.
export interface InstallResult {
  /** The circuit whose key was installed. */
  circuit: 'parallel' | 'staffed';
  circuitId: string;
  previousCircuitId: string;
  /** The installed wasm is not the one pinned before (allowed only with allowCircuitChange). */
  wasmChanged: boolean;
  zkeyParts: number;
}

export function installCeremonyKey(input: {
  /** The app tree to change: the repository root, or a scratch copy in a test. */
  root: string;
  /** The finished ceremony folder. */
  dir: string;
  /** The output folder of `ceremony compile` (one .r1cs and its <base>_js/<base>.wasm). */
  compiled: string;
  ptau: string;
  policy?: { minContributors: number; minBeaconIterationsExp: number };
  verifyMode?: 'scratch' | 'init';
  expectPtauSha256?: string;
  allowCircuitChange?: boolean;
  /** Which circuit's key to install (scripts/circuits.mjs). Default: the one `root` ships (BOUND_CIRCUIT). */
  circuit?: 'parallel' | 'staffed';
  log?: (line: string) => void;
}): Promise<InstallResult>;
