// P2: process and absence proofs over the witness log (docs/plans/p2-process-absence-proofs.md §2 to §4).
import type { Head, Leaf } from './log';

/** The kind of a log event (`Leaf.type`). */
export type LeafType = Leaf['type'];

/**
 * What a proof can say about a range of leaves. A closed list of data, never code: a verifier evaluates it itself. A new
 * rule kind is a new proof version (CLAUDE.md §4.5).
 *
 * - `needs-earlier`: every leaf of kind `trigger` has, at a smaller position inside the range, a leaf of kind `needs`
 *   (on the same subject when `sameSubject`). "Earlier" is log position, never the source's clock (D-13).
 * - `never`: no leaf in the range has kind `type`. This is the absence proof.
 */
export type ProcessRule =
  | { kind: 'needs-earlier'; trigger: LeafType; needs: LeafType; sameSubject: boolean }
  | { kind: 'never'; type: LeafType };

/**
 * Every leaf of positions `[from, to)` of the log that `head` commits to, in full (a leaf hash covers all eight fields, so the
 * verifier needs all of them, the salt included), plus the hashes of the subtrees outside the range so the verifier can rebuild
 * the root. `path` holds canonical decimal strings, in the order `verifyRange` consumes them.
 */
export interface ProcessProof {
  v: 1;
  head: Head;
  rule: ProcessRule;
  from: number;
  to: number;
  leaves: Leaf[];
  path: string[];
}

/** The file the data owner hands over: the proof and the public key that signed its head, for a verifier to compare out of band. */
export interface ProcessProofFile {
  v: 1;
  signKey: string;
  proof: ProcessProof;
}
