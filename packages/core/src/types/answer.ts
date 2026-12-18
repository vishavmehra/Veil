// technical-doc §3.3: Answers and transcript.
import type { GateDecision } from './probe';

/** technical-doc §3.3. Bool, bucket/dict index, or per-group indices. */
export type AnswerValue = boolean | number | number[];

/** technical-doc §3.3 */
export interface Answer {
  probeId: string;
  value: AnswerValue;
  costBits: number;
  tick: number; // release tick index
}

/** technical-doc §3.3 */
export interface TranscriptEntry {
  n: number; // 0-based position
  ticket: string; // issue key
  fileHash: string; // SHA-256 of the file bytes, hex
  probeId: string;
  probeText: string;
  decision: GateDecision;
  answer?: AnswerValue;
  prevHash: string; // hash of entry n-1, or 64 zeros
  hash: string; // SHA-256 of canonical JSON of the fields above
}
