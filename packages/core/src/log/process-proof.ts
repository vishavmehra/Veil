// Process and absence proofs (P2, docs/plans/p2-process-absence-proofs.md). The data owner opens a contiguous range of leaves
// [from, to) under a signed head, in full, with the hashes of everything outside the range; a verifier rebuilds the head's
// root from them (so no leaf in the range was skipped, added or moved) and then evaluates a rule over the leaves itself.
// Pure: hashing and the trust decision about a head are passed in, as in `checkLeafDisclosure` (disclosure.ts).
import { PROCESS_PROOF_MAX_LEAVES } from '../config';
import type { Head, Leaf } from '../types/log';
import type { ProcessProof, ProcessRule } from '../types/process';
import { parseFieldDecimal, type HashNode } from './hash';
import { evaluateRule, isProcessRule } from './process-rules';
import { proveRange, verifyRange } from './range';

export interface ProcessDeps {
  /** `hashLeaf(packLeaf(leaf, sha248))`. May throw on a leaf that cannot be packed. */
  leafHash: (leaf: Leaf) => bigint;
  hashNode: HashNode;
  /** True if the verifier trusts this head: the one it pinned (P-10), or one signed by a key it holds. */
  headTrusted: (head: Head) => boolean;
  /**
   * The range this verifier wants to see. A verifier that wants "everything since I last looked" passes the size of the head
   * it pinned before as `from` and the new head's size as `to`; any other range is refused, so an event cannot be left out
   * by choosing where the range starts or stops.
   */
  expect?: { from?: number; to?: number };
}

export type ProcessRejection =
  | 'malformed' // not a proof of this version, or a field of the wrong type
  | 'too-many-leaves' // more events than PROCESS_PROOF_MAX_LEAVES
  | 'untrusted-head' // the head is not one the verifier trusts
  | 'bad-head' // the head's root is not a canonical field element
  | 'bad-range' // empty, backwards, beyond the head's size, or not as many leaves as the range holds
  | 'range-not-expected' // not the range the verifier asked for
  | 'leaf-position' // a leaf is not at the position its place in the range gives it
  | 'bad-leaf' // a leaf cannot be packed into field elements
  | 'not-in-log' // the leaves and path do not rebuild the head's root
  | 'rule-false' // the leaves are genuine and the rule does not hold; `seq` is the first event that breaks it
  | 'not-absence'; // `verifyAbsenceProof` was given a rule that is not an absence rule

export type ProcessCheck =
  | { ok: true; from: number; to: number; events: number; matched: number }
  | { ok: false; reason: ProcessRejection; seq?: number };

const MAX_PATH = 128;
const MAX_ELEMENT_CHARS = 80; // a BN254 field element is at most 77 decimal digits

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/**
 * Checks, cheapest and most decisive first, that `proof.leaves` are exactly the leaves at positions [from, to) of the log
 * `proof.head` commits to, and that `proof.rule` holds for them. Never throws. `matched: 0` in the result means the rule held
 * because no event in the range was of the kind it is about; a screen must say so.
 *
 * What a pass shows: the rule held over this range of this site's log. It does not show anything about events outside the
 * range, that the events are true in the tracker, or when they happened (`sourceAt` is the source's clock and is never read).
 */
export function verifyProcessProof(proof: ProcessProof, deps: ProcessDeps): ProcessCheck {
  try {
    return check(proof, deps);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
}

function check(proof: ProcessProof, deps: ProcessDeps): ProcessCheck {
  const { head, rule, from, to, leaves, path } = proof;
  if (proof.v !== 1 || !isProcessRule(rule) || !Array.isArray(leaves) || !Array.isArray(path)) {
    return { ok: false, reason: 'malformed' };
  }
  // A path for any log that fits in a safe integer has at most 2 * 53 elements; a longer one is not a proof, whatever it holds.
  if (path.length > MAX_PATH || path.some((p) => typeof p !== 'string' || p.length > MAX_ELEMENT_CHARS)) {
    return { ok: false, reason: 'malformed' };
  }
  if (!isCount(from) || !isCount(to) || from >= to) return { ok: false, reason: 'bad-range' };
  if (to - from > PROCESS_PROOF_MAX_LEAVES) return { ok: false, reason: 'too-many-leaves' };
  if (!deps.headTrusted(head)) return { ok: false, reason: 'untrusted-head' };
  const root = parseFieldDecimal(head.root);
  if (root === undefined || !isCount(head.size)) return { ok: false, reason: 'bad-head' };
  if (to > head.size || leaves.length !== to - from) return { ok: false, reason: 'bad-range' };
  const want = deps.expect;
  if (want !== undefined && ((want.from !== undefined && want.from !== from) || (want.to !== undefined && want.to !== to))) {
    return { ok: false, reason: 'range-not-expected' };
  }
  if (leaves.some((leaf, i) => leaf.seq !== from + i)) return { ok: false, reason: 'leaf-position' };
  let hashes: bigint[];
  try {
    hashes = leaves.map((leaf) => deps.leafHash(leaf));
  } catch {
    return { ok: false, reason: 'bad-leaf' };
  }
  if (!verifyRange(hashes, from, to, head.size, path, root, deps.hashNode)) return { ok: false, reason: 'not-in-log' };
  const verdict = evaluateRule(rule, leaves);
  return verdict.ok
    ? { ok: true, from, to, events: leaves.length, matched: verdict.matched }
    : { ok: false, reason: 'rule-false', seq: verdict.seq };
}

/** The absence proof: `verifyProcessProof` for a proof whose rule is `never`. A proof of any other rule is `not-absence`. */
export function verifyAbsenceProof(proof: ProcessProof, deps: ProcessDeps): ProcessCheck {
  const rule = (proof as { rule?: unknown } | null | undefined)?.rule;
  return isProcessRule(rule) && rule.kind !== 'never'
    ? { ok: false, reason: 'not-absence' }
    : verifyProcessProof(proof, deps);
}

export interface ProcessBuild {
  head: Head;
  /** Every leaf of the log `head` commits to: `head.size` of them, in position order. */
  leaves: readonly Leaf[];
  from: number;
  to: number;
  rule: ProcessRule;
}

export type ProcessBuilt =
  | { ok: true; proof: ProcessProof }
  | { ok: false; reason: 'bad-range' | 'too-many-leaves' | 'bad-rule' | 'bad-log' | 'rule-false'; seq?: number };

/**
 * Builds the proof for [from, to) of the log `build.head` commits to. Refuses, with the first event that breaks it, a rule that
 * is false for that range: a false statement has no proof, and nothing is handed out. A proof is also checked against the head's
 * root before it is returned, so storage that no longer matches the head (`bad-log`) cannot produce a file that fails later.
 * Throws only if `leafHash` throws on a stored leaf.
 */
export function buildProcessProof(build: ProcessBuild, deps: Pick<ProcessDeps, 'leafHash' | 'hashNode'>): ProcessBuilt {
  const { head, leaves, from, to, rule } = build;
  if (!isCount(from) || !isCount(to) || from >= to || to > head.size) return { ok: false, reason: 'bad-range' };
  if (to - from > PROCESS_PROOF_MAX_LEAVES) return { ok: false, reason: 'too-many-leaves' };
  if (!isProcessRule(rule)) return { ok: false, reason: 'bad-rule' };
  const root = parseFieldDecimal(head.root);
  if (root === undefined || leaves.length !== head.size || leaves.some((l, i) => l.seq !== i)) {
    return { ok: false, reason: 'bad-log' };
  }
  const range = leaves.slice(from, to);
  const verdict = evaluateRule(rule, range);
  if (!verdict.ok) return { ok: false, reason: 'rule-false', seq: verdict.seq };
  const hashes = leaves.map((l) => deps.leafHash(l));
  const path = proveRange(hashes, from, to, head.size, deps.hashNode);
  if (!verifyRange(hashes.slice(from, to), from, to, head.size, path, root, deps.hashNode)) {
    return { ok: false, reason: 'bad-log' };
  }
  return { ok: true, proof: { v: 1, head, rule, from, to, leaves: range, path } };
}
