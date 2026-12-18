// Head pinning (technical-doc §5.8, constraints P-10). Pure: signature checking is passed in.
import type { ConsistencyProof, Head } from '../types/log';
import { parseFieldDecimal, type HashNode } from './hash';
import { verifyConsistency } from './proofs';

/**
 * The signed message is the canonical JSON of exactly these fields, in this order (`sig` is not signed).
 * Signing and canonical JSON are done by packages/crypto; this list is the single source for both sides.
 */
export const HEAD_SIGNED_FIELDS = ['org', 'size', 'root', 'at'] as const;

/** The fields of `head` that are signed, in `HEAD_SIGNED_FIELDS` order, without `sig`. */
export function headSigningFields(head: Head): Pick<Head, (typeof HEAD_SIGNED_FIELDS)[number]> {
  return { org: head.org, size: head.size, root: head.root, at: head.at };
}

export type HeadRejection = 'bad-signature' | 'root-mismatch' | 'rollback' | 'inconsistent' | 'missing-proof';

export type HeadCheck = { ok: true; pin: Head } | { ok: false; reason: HeadRejection };

// >>> PROTECTED P-10: head pinning. See docs/constraints.md §3. Do not edit without owner approval.
/**
 * Decide whether to accept `head` from a partner, given the head pinned earlier (if any).
 * Returns the pin to store on success. A rejected head never changes the pin.
 *
 *   bad signature                         -> bad-signature
 *   malformed size/root, or other org     -> inconsistent
 *   no pin                                -> pin it (first contact)
 *   same size                             -> same root required, else root-mismatch; pin unchanged
 *   bigger                                -> consistency proof required (missing-proof), and it must
 *                                            link pin.size/pin.root to head.size/head.root (inconsistent)
 *   smaller                               -> rollback
 */
export function checkHead(
  pin: Head | undefined,
  head: Head,
  consistency: ConsistencyProof | undefined,
  verifySig: (h: Head) => boolean,
  hashNode: HashNode,
): HeadCheck {
  if (!verifySig(head)) return { ok: false, reason: 'bad-signature' };
  const root = parseFieldDecimal(head.root);
  if (!Number.isSafeInteger(head.size) || head.size < 0 || root === undefined) {
    return { ok: false, reason: 'inconsistent' };
  }
  if (pin === undefined) return { ok: true, pin: head };
  if (pin.org !== head.org) return { ok: false, reason: 'inconsistent' };

  if (head.size < pin.size) return { ok: false, reason: 'rollback' };
  if (head.size === pin.size) {
    return root === parseFieldDecimal(pin.root) ? { ok: true, pin } : { ok: false, reason: 'root-mismatch' };
  }
  if (consistency === undefined) return { ok: false, reason: 'missing-proof' };
  const pinRoot = parseFieldDecimal(pin.root);
  const linked =
    pinRoot !== undefined &&
    consistency.from === pin.size &&
    consistency.to === head.size &&
    verifyConsistency(pinRoot, root, consistency, hashNode);
  return linked ? { ok: true, pin: head } : { ok: false, reason: 'inconsistent' };
}
// <<< PROTECTED P-10
