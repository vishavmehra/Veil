// P1 single-event disclosure (roadmap §2.2 item 2, flow §8): reveal exactly one leaf of the witness log, with its salt
// and its inclusion path, so a verifier can check that this one event is in the log a signed head commits to. Every
// other leaf stays hidden: the path holds only hashes of subtrees, and each leaf carries a 128-bit salt (LEAF_SALT_BITS),
// so a sibling hash cannot be guessed back into an event. Pure: the hash functions and the trust decision are passed in.
import type { Head, InclusionProof, Leaf } from '../types/log';
import { parseFieldDecimal, type HashNode } from './hash';
import { verifyInclusion } from './proofs';

/** The disclosure: one leaf and the proof that it is inside `head`. The same shape is the body of a `disclosure` envelope. */
export interface LeafDisclosure {
  v: 1;
  head: Head;
  leaf: Leaf;
  inclusion: InclusionProof;
}

export type DisclosureRejection =
  | 'untrusted-head' // the head is not one the verifier trusts (bad signature, or not the pinned head)
  | 'bad-head' // the head's root is not a canonical field element
  | 'inclusion-mismatch' // the proof is not for this leaf's position, or not for this head's size
  | 'bad-leaf' // the leaf cannot be packed into field elements
  | 'leaf-not-in-log'; // the path does not lead from this leaf to this head's root

export type DisclosureCheck = { ok: true } | { ok: false; reason: DisclosureRejection };

export interface DisclosureDeps {
  /** `hashLeaf(packLeaf(leaf, sha248))`. May throw on a leaf that cannot be packed. */
  leafHash: (leaf: Leaf) => bigint;
  hashNode: HashNode;
  /**
   * True if the verifier trusts this head. A site checking a partner passes "this is the pinned head" (the pin was
   * signature-checked when it was set, P-10); an auditor with only a public key passes a signature check.
   */
  headTrusted: (head: Head) => boolean;
}

/**
 * Checks, cheapest and most decisive first, that `d.leaf` is the leaf at `d.inclusion.seq` of the log `d.head` commits to.
 * Never throws. `inclusion.size` is compared with `head.size` here because the path alone cannot tell sizes with the
 * same tree shape apart (see `verifyInclusion`).
 */
export function checkLeafDisclosure(d: LeafDisclosure, deps: DisclosureDeps): DisclosureCheck {
  const { head, leaf, inclusion } = d;
  if (!deps.headTrusted(head)) return { ok: false, reason: 'untrusted-head' };
  const root = parseFieldDecimal(head.root);
  if (root === undefined) return { ok: false, reason: 'bad-head' };
  if (inclusion.seq !== leaf.seq || inclusion.size !== head.size) return { ok: false, reason: 'inclusion-mismatch' };
  let leafHash: bigint;
  try {
    leafHash = deps.leafHash(leaf);
  } catch {
    return { ok: false, reason: 'bad-leaf' };
  }
  return verifyInclusion(leafHash, inclusion, root, deps.hashNode)
    ? { ok: true }
    : { ok: false, reason: 'leaf-not-in-log' };
}
