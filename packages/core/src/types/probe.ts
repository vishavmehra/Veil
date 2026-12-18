// technical-doc §3.2: Probes.
import type { Label } from './labels';
import type { OrgId } from './partner';

import type { Ast } from '../probe/ast';

/** technical-doc §3.2 */
export interface Probe {
  id: string; // ULID
  text: string; // the probe source, at most 2,000 characters
  schemaId: string;
  sender: OrgId;
  sig: string; // Ed25519 signature over (id, text, schemaId)
}

/** technical-doc §3.2 */
export type OutputShape =
  | { kind: 'bool' }
  | { kind: 'buckets'; edges: number[] } // k = edges.length buckets, at most 8
  | { kind: 'dict'; dict: string } // index into an approved dictionary
  // at most 8 groups. DOC-GAP: `groups` (listed values + "other") is not in technical-doc §3.2; the cost
  // formula (P-5) and the evaluator's shape check (P-7) both need the count from the shape alone.
  | { kind: 'grouped'; by: string; groups: number; inner: OutputShape };

/** technical-doc §3.2 */
export interface TypedProbe {
  probe: Probe;
  ast: Ast;
  resultLabel: Label;
  shape: OutputShape;
  declassifier: 'none' | 'exists' | 'same' | 'bucketed-count';
  costBits: number; // worst case, from shape and declassifier; 0 when resultLabel is public
}

/** technical-doc §3.2 */
export type GateDecision =
  { kind: 'release'; costBits: number } | { kind: 'refuse'; rule: RefusalRule; detail: string };

/** technical-doc §3.2 */
export type RefusalRule =
  | 'parse-error'
  | 'unknown-field'
  | 'no-output-shape'
  | 'too-many-outputs'
  | 'sealed-dependency'
  | 'no-declassifier'
  | 'budget-exceeded'
  | 'bad-signature'
  | 'rate-limit'
  | 'type-error' // D-37
  | 'wrong-partner'; // SEC-02: the ticket is bound to another partner (decided from the sender, never data)
