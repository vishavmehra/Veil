// Range proof for the witness log (P2, docs/plans/p2-process-absence-proofs.md §2). Opens the contiguous leaves [from, to) of
// the RFC 6962 tree of the first `size` leaves: the verifier is given those leaf hashes plus the hash of every maximal subtree
// wholly outside the range, left to right, and rebuilds the root. The tree's shape is fixed by `size`, so a leaf that is
// omitted, added, swapped or moved changes the root. Pure; reads only tree.ts and hash.ts (P-9: nothing there is edited).
import { parseFieldDecimal, type HashNode } from './hash';
import { rootOfRange, splitPoint } from './tree';

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

/**
 * Rebuilds the node over [lo, hi). A subtree with no leaf in [from, to) comes from `outside`; a leaf in the range comes from
 * `leafAt`; anything between is the hash of its two halves, left first. The same walk serves the prover (which records what
 * `outside` returns) and the verifier (which consumes the recorded values in the same order), so they cannot disagree.
 */
function rebuild(
  lo: number,
  hi: number,
  range: { from: number; to: number },
  leafAt: (i: number) => bigint,
  outside: (lo: number, hi: number) => bigint | undefined,
  hashNode: HashNode,
): bigint | undefined {
  if (hi <= range.from || lo >= range.to) return outside(lo, hi);
  if (hi - lo === 1) return leafAt(lo);
  const k = splitPoint(hi - lo);
  const left = rebuild(lo, lo + k, range, leafAt, outside, hashNode);
  const right = rebuild(lo + k, hi, range, leafAt, outside, hashNode);
  return left === undefined || right === undefined ? undefined : hashNode(left, right);
}

const validRange = (from: number, to: number, size: number): boolean =>
  isCount(from) && isCount(to) && isCount(size) && from < to && to <= size;

/**
 * The hashes of the subtrees outside [from, to) in the tree of the first `size` leaves, as canonical decimal strings, in
 * the order `verifyRange` consumes them. At most 2 * ceil(log2(size)) of them. Cost: one node hash per leaf outside the
 * range (a cache of interior nodes would make this logarithmic; not built, see the design note §7).
 * Throws RangeError unless 0 <= from < to <= size <= leafHashes.length.
 */
export function proveRange(
  leafHashes: readonly bigint[],
  from: number,
  to: number,
  size: number,
  hashNode: HashNode,
): string[] {
  if (!validRange(from, to, size) || size > leafHashes.length) throw new RangeError('range proof out of range');
  const path: string[] = [];
  rebuild(
    0,
    size,
    { from, to },
    (i) => leafHashes[i] as bigint,
    (lo, hi) => {
      const h = rootOfRange(leafHashes, lo, hi, hashNode);
      path.push(h.toString());
      return h;
    },
    hashNode,
  );
  return path;
}

/**
 * True iff `rangeHashes` (the leaf hashes at positions from, from+1, ..., to-1, in that order) and `path` rebuild `root`, the
 * root of the tree of the first `size` leaves. `size` must be the size of the head that `root` belongs to: it fixes the shape
 * the proof is read against. The path must be used up exactly and every element must be a canonical decimal string.
 */
export function verifyRange(
  rangeHashes: readonly bigint[],
  from: number,
  to: number,
  size: number,
  path: readonly string[],
  root: bigint,
  hashNode: HashNode,
): boolean {
  if (!validRange(from, to, size) || rangeHashes.length !== to - from) return false;
  const parsed: bigint[] = [];
  for (const p of path) {
    const v = parseFieldDecimal(p);
    if (v === undefined) return false;
    parsed.push(v);
  }
  let next = 0;
  const rebuilt = rebuild(
    0,
    size,
    { from, to },
    (i) => rangeHashes[i - from] as bigint,
    () => parsed[next++],
    hashNode,
  );
  return rebuilt !== undefined && next === parsed.length && rebuilt === root;
}
