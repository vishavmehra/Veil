// technical-doc §4.2: envelope bodies, with the control ops of D-36.
// The envelope's `body` field is the base64 of one of these (sealed, except pair and pair-ack).
import type { Answer } from '../types/answer';
import type { ConsistencyProof, Head, InclusionProof, Leaf } from '../types/log';
import type { Envelope } from '../types/partner';
import type { Probe } from '../types/probe';
import type { CompletionNotice } from '../schedule/completion';
import type { BoundProof } from '../types/schedule';
import type { ClosureNotice } from '../transcript/closure';

/** D-36. `pair` and `pair-ack` come from a partner that is not yet active; the rest require `active`. */
export type ControlOp =
  | 'pair' | 'pair-ack' | 'confirm' | 'rotate' | 'policy' | 'ladder' | 'bound-request'
  // Least-disclosure request (design-doc §8.2; owner approval 2026-12-18): data owner to asker, `{ probeId, text }`.
  | 'cheaper-request';

/** Control ops a `pending` partner may send, and only with a valid pairing MAC (D-36, P-11). */
export type PairingOp = 'pair' | 'pair-ack';

export type ControlBody =
  // D-36: signed but not sealed; `mac` is the hex HMAC-SHA256 of the canonical body (without `mac`) under the pairing code.
  | { type: 'control'; op: PairingOp; data: unknown; mac: string }
  | { type: 'control'; op: Exclude<ControlOp, PairingOp>; data: unknown };

/** technical-doc §4.2 with D-36. */
export type Body =
  | { type: 'probe'; scope: string; probe: Probe }
  | { type: 'answer'; scope: string; answer: Answer; transcriptHash: string }
  | { type: 'head'; head: Head; consistency?: ConsistencyProof }
  // P2: a completion notice rides the `proof` envelope (`proof.kind === 'completion'`), so the acceptance order in
  // `inbound.ts` is unchanged and no envelope type is added. Told apart, field by field, in `resolvers/proof`.
  // `ClosureNotice`: the data owner's "this exchange is closed", carried as a proof of what its log now holds (task transcript-export).
  | { type: 'proof'; scope: string; proof: BoundProof | CompletionNotice | ClosureNotice }
  | { type: 'disclosure'; leaf: Leaf; inclusion: InclusionProof } // P1
  | ControlBody;

// Compile-time checks: the body tag set is exactly the envelope type set, and the tables below are exhaustive.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type MustBeTrue<T extends true> = T;
export type BodyTypesMatchEnvelopeTypes = MustBeTrue<Same<Body['type'], Envelope['type']>>;

const TYPE_TABLE: Record<Envelope['type'], true> = {
  probe: true,
  answer: true,
  head: true,
  proof: true,
  disclosure: true,
  control: true,
};

const CONTROL_OP_TABLE: Record<ControlOp, true> = {
  pair: true,
  'pair-ack': true,
  confirm: true,
  rotate: true,
  policy: true,
  ladder: true,
  'bound-request': true,
  'cheaper-request': true,
};

export const ENVELOPE_TYPES = Object.keys(TYPE_TABLE) as Envelope['type'][];
export const CONTROL_OPS = Object.keys(CONTROL_OP_TABLE) as ControlOp[];

const TYPE_SET: ReadonlySet<string> = new Set(ENVELOPE_TYPES);

export function isEnvelopeType(s: string): s is Envelope['type'] {
  return TYPE_SET.has(s);
}
