// Inclusion and consistency proofs for the witness log (technical-doc §5.7).
// Proving follows RFC 6962 §2.1.1 (PATH) and §2.1.2 (PROOF/SUBPROOF); verifying follows RFC 9162 §2.1.3.2
// and §2.1.4.2. Proof elements are decimal strings (types/log.ts); hashes inside are bigint.
import type { ConsistencyProof, InclusionProof } from '../types/log';
import { parseFieldDecimal, type HashNode } from './hash';
import { EMPTY_ROOT, rootOfRange, splitPoint } from './tree';

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;
const isPowerOfTwo = (n: number): boolean => n >= 1 && splitPoint(n + 1) === n; // largest power of 2 below n+1 is n
const half = (n: number): number => Math.floor(n / 2);
const isOdd = (n: number): boolean => n % 2 === 1;

/** Every element must be a canonical decimal string; otherwise the whole proof is invalid. */
function parsePath(path: readonly string[]): bigint[] | undefined {
  const out: bigint[] = [];
  for (const p of path) {
    const v = parseFieldDecimal(p);
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}

/** RFC 6962 PATH(m, D[lo:hi]) with m an absolute index. Siblings come out deepest first. */
function inclusionPath(leaves: readonly bigint[], m: number, lo: number, hi: number, h: HashNode): bigint[] {
  if (hi - lo === 1) return [];
  const k = splitPoint(hi - lo);
  return m - lo < k
    ? [...inclusionPath(leaves, m, lo, lo + k, h), rootOfRange(leaves, lo + k, hi, h)]
    : [...inclusionPath(leaves, m, lo + k, hi, h), rootOfRange(leaves, lo, lo + k, h)];
}

/** RFC 6962 SUBPROOF(m, D[lo:lo+n], complete) with m a count of leaves inside the range. Requires 0 < m <= n. */
function subProof(
  leaves: readonly bigint[],
  m: number,
  lo: number,
  n: number,
  complete: boolean,
  h: HashNode,
): bigint[] {
  if (m === n) return complete ? [] : [rootOfRange(leaves, lo, lo + n, h)];
  const k = splitPoint(n);
  return m <= k
    ? [...subProof(leaves, m, lo, k, complete, h), rootOfRange(leaves, lo + k, lo + n, h)]
    : [...subProof(leaves, m - k, lo + k, n - k, false, h), rootOfRange(leaves, lo, lo + k, h)];
}

/** Audit path for leaf `index` in the tree of the first `size` leaves. Throws RangeError on a bad request. */
export function proveInclusion(
  leafHashes: readonly bigint[],
  index: number,
  size: number,
  hashNode: HashNode,
): InclusionProof {
  if (!isCount(size) || size > leafHashes.length || !isCount(index) || index >= size) {
    throw new RangeError('inclusion proof out of range');
  }
  const path = inclusionPath(leafHashes, index, 0, size, hashNode).map(String);
  return { seq: index, size, path };
}

/**
 * RFC 9162 §2.1.3.2: recompute the root from the leaf hash and the path; compare with `root`.
 * `proof.size` only fixes the shape of the path; several sizes can share one shape, so the caller must
 * check that `proof.size` equals the size of the head that `root` belongs to.
 */
export function verifyInclusion(
  leafHash: bigint,
  proof: InclusionProof,
  root: bigint,
  hashNode: HashNode,
): boolean {
  if (!isCount(proof.seq) || !isCount(proof.size) || proof.seq >= proof.size) return false;
  const path = parsePath(proof.path);
  if (path === undefined) return false;
  let fn = proof.seq;
  let sn = proof.size - 1;
  let r = leafHash;
  for (const p of path) {
    if (sn === 0) return false;
    if (isOdd(fn) || fn === sn) {
      r = hashNode(p, r);
      while (!isOdd(fn) && fn !== 0) {
        fn = half(fn);
        sn = half(sn);
      }
    } else {
      r = hashNode(r, p);
    }
    fn = half(fn);
    sn = half(sn);
  }
  return sn === 0 && r === root;
}

/**
 * Proof that the tree of the first `from` leaves is a prefix of the tree of the first `to` leaves.
 * RFC edge cases: from = 0 (the empty tree is a prefix of everything) and from = to give an empty path.
 * Throws RangeError unless 0 <= from <= to <= leafHashes.length.
 */
export function proveConsistency(
  leafHashes: readonly bigint[],
  from: number,
  to: number,
  hashNode: HashNode,
): ConsistencyProof {
  if (!isCount(from) || !isCount(to) || from > to || to > leafHashes.length) {
    throw new RangeError('consistency proof out of range');
  }
  const path = from === 0 || from === to ? [] : subProof(leafHashes, from, 0, to, true, hashNode).map(String);
  return { from, to, path };
}

/**
 * RFC 9162 §2.1.4.2. True iff `proof` shows the tree with root `fromRoot` (size proof.from) is a prefix of the
 * tree with root `toRoot` (size proof.to). The empty tree (from = 0) has root 0n and is a prefix of any tree.
 */
export function verifyConsistency(
  fromRoot: bigint,
  toRoot: bigint,
  proof: ConsistencyProof,
  hashNode: HashNode,
): boolean {
  const { from, to } = proof;
  if (!isCount(from) || !isCount(to) || from > to) return false;
  const path = parsePath(proof.path);
  if (path === undefined) return false;
  if (from === to) return path.length === 0 && fromRoot === toRoot && (from > 0 || fromRoot === EMPTY_ROOT);
  if (from === 0) return path.length === 0 && fromRoot === EMPTY_ROOT;

  // The old tree's root is a node of the new tree's proof only when `from` is a perfect subtree.
  const nodes = isPowerOfTwo(from) ? [fromRoot, ...path] : path;
  const first = nodes[0];
  if (first === undefined) return false;
  let fn = from - 1;
  let sn = to - 1;
  while (isOdd(fn)) {
    fn = half(fn);
    sn = half(sn);
  }
  let fr = first;
  let sr = first;
  for (const c of nodes.slice(1)) {
    if (sn === 0) return false;
    if (isOdd(fn) || fn === sn) {
      fr = hashNode(c, fr);
      sr = hashNode(c, sr);
      while (!isOdd(fn) && fn !== 0) {
        fn = half(fn);
        sn = half(sn);
      }
    } else {
      sr = hashNode(sr, c);
    }
    fn = half(fn);
    sn = half(sn);
  }
  return fr === fromRoot && sr === toRoot && sn === 0;
}
