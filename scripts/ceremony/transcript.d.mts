// Types for scripts/ceremony/transcript.mjs, so the tests can import it under strict TypeScript.
export const TRANSCRIPT_KIND: 'veil.ceremony/1';
export const PRODUCTION_POLICY: Readonly<{ minContributors: number; minBeaconIterationsExp: number }>;

export interface CeremonyPolicy {
  minContributors: number;
  minBeaconIterationsExp: number;
  /** How the beacon value is fixed before round one, in words an auditor can check. */
  beaconRule: string;
}

export interface InitStep {
  type: 'init';
  file: string;
  sha256: string;
  at: string;
}
export interface ContributionStep {
  type: 'contribution';
  name: string;
  file: string;
  inputSha256: string;
  sha256: string;
  /** 64-byte BLAKE2b returned by `zkey contribute`, 128 lowercase hex characters. */
  contributionHash: string;
  at: string;
}
export interface BeaconStep extends Omit<ContributionStep, 'type'> {
  type: 'beacon';
  beaconHash: string;
  beaconSource: string;
  numIterationsExp: number;
}
export type CeremonyStep = InitStep | ContributionStep | BeaconStep;

export interface CeremonyFinal {
  zkeySha256: string;
  /** 128 hex: the circuit hash `zkey verify` prints. */
  circuitHash: string;
  /** SHA-256 of the exact bytes of vkey.json. */
  circuitId: string;
}

export interface Transcript {
  kind: 'veil.ceremony/1';
  v: 1;
  circuit: { name: string; r1cs: { file: string; sha256: string } };
  ptau: { file: string; sha256: string; source: string };
  policy: CeremonyPolicy;
  steps: CeremonyStep[];
  final?: CeremonyFinal;
}

export interface ObservedContribution {
  index: number;
  name: string;
  contributionHash: string;
  type: 'contribution' | 'beacon';
  beaconHash?: string;
  numIterationsExp?: number;
}
export interface VerifyLog {
  circuitHash: string;
  contributions: ObservedContribution[];
}
export interface Observed {
  ptauSha256?: string;
  r1csSha256?: string;
  zkeySha256?: string;
  circuitId?: string;
  verify?: VerifyLog;
}
export interface CheckOptions {
  policy?: { minContributors: number; minBeaconIterationsExp: number };
  expectPtauSha256?: string;
  partial?: boolean;
}
export interface CheckError {
  rule: 'shape' | 'chain' | 'names' | 'hashes' | 'count' | 'beacon' | 'time' | 'ptau' | 'observed' | 'final' | 'policy';
  message: string;
}
export interface CheckResult {
  ok: boolean;
  errors: CheckError[];
}

export function validContributorName(name: unknown): boolean;
export function normalizeBeaconHex(text: unknown): string | undefined;
export function newTranscript(input: {
  circuitName: string;
  r1cs: { file: string; sha256: string };
  ptau: { file: string; sha256: string; source: string };
  policy: CeremonyPolicy;
  initStep: Omit<InitStep, 'type'>;
}): Transcript;
export function withStep(t: Transcript, step: ContributionStep | BeaconStep): Transcript;
export function withFinal(t: Transcript, final: CeremonyFinal): Transcript;
export function tipOf(t: Transcript): CeremonyStep;
export function isClosed(t: Transcript): boolean;
export function contributionCount(t: Transcript): number;
export function attestationText(t: Transcript, index: number): string;
export function parseVerifyLog(messages: readonly string[]): VerifyLog;
export function checkTranscript(transcript: unknown, observed?: Observed, options?: CheckOptions): CheckResult;
