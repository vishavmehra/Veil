// Types for scripts/ceremony/lib.mjs, so the tests can import it under strict TypeScript.
import type { CeremonyPolicy, CheckError, ContributionStep, Observed, Transcript, VerifyLog } from './transcript.mjs';

export const CIRCOM_VERSION: string;
export const CIRCOM_SHA256: Readonly<Record<string, string>>;
export const PTAU: Readonly<{ file: string; sha256: string; blake2b512: string; source: string }>;

export type VerifyInput = 'scratch' | 'init' | 'none';
export type Log = (line: string) => void;
type Now = () => Date;

export function sha256Bytes(bytes: Uint8Array): string;
export function sha256File(path: string): string;
export function captureLog(): {
  logger: { debug(m: unknown): void; info(m: unknown): void; warn(m: unknown): void; error(m: unknown): void };
  out: { info: string[]; warn: string[]; error: string[] };
};

export function findCircom(root: string): string;
export function compileCircuit(input: { root: string; main: string; outDir: string; circom?: string; log?: Log }): {
  r1cs: string;
  wasm: string;
};

export function verifyZkey(input: { r1cs: string; ptau: string; zkey: string; init?: string }): Promise<
  { ok: true; verify: VerifyLog; warnings: string[] } | { ok: false; errors: string[] }
>;
export function exportVkey(zkey: string): Promise<{ bytes: Uint8Array; circuitId: string }>;
export function readTranscript(dir: string): Transcript;

export function initCeremony(input: {
  dir: string;
  r1cs: string;
  ptau: string;
  circuitName?: string;
  policy: CeremonyPolicy;
  ptauMeta?: { file: string; sha256: string; source: string };
  now?: Now;
  log?: Log;
}): Promise<Transcript>;

export function contribute(input: {
  dir: string;
  ptau: string;
  name: string;
  entropy?: string;
  expectPtauSha256?: string;
  verifyInput?: VerifyInput;
  now?: Now;
  log?: Log;
}): Promise<{ transcript: Transcript; attestation: string }>;

export function handoff(input: { dir: string; out: string; withInit?: boolean }): string[];

export function acceptContribution(input: {
  dir: string;
  from: string;
  ptau: string;
  expectPtauSha256?: string;
  verifyMode?: 'scratch' | 'init';
  log?: Log;
}): Promise<{ transcript: Transcript; step: ContributionStep }>;

export function applyBeacon(input: {
  dir: string;
  ptau: string;
  beaconHex: string;
  beaconSource: string;
  iterationsExp: number;
  name?: string;
  expectPtauSha256?: string;
  verifyInput?: VerifyInput;
  now?: Now;
  log?: Log;
}): Promise<{ transcript: Transcript; attestation: string }>;

export function finalizeCeremony(input: {
  dir: string;
  ptau: string;
  expectPtauSha256?: string;
  policy?: { minContributors: number; minBeaconIterationsExp: number };
  verifyMode?: 'scratch' | 'init';
  log?: Log;
}): Promise<{ transcript: Transcript; circuitId: string }>;

export function verifyCeremony(input: {
  dir: string;
  ptau: string;
  expectPtauSha256?: string;
  policy?: { minContributors: number; minBeaconIterationsExp: number };
  verifyMode?: 'scratch' | 'init';
  log?: Log;
}): Promise<{ ok: boolean; errors: CheckError[]; transcript: Transcript; circuitId: string | undefined }>;

export type { Observed };
