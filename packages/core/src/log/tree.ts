// The witness log's Merkle tree: RFC 6962 history tree over already-hashed leaves (technical-doc §5.7).
// Append-only by construction: nothing in this file updates, replaces or deletes a leaf (constraints P-9).
import type { HashNode } from './hash';

/**
 * Root of the empty tree. RFC 6962 hashes the empty string; here the empty tree has no hash at all, so the
 * root is defined as 0n. Verifiers must treat "size 0" and "root 0" together (see `verifyConsistency`).
 */
export const EMPTY_ROOT = 0n;

/**
 * The right edge of the tree: the roots of the perfect subtrees that make up `size` leaves, largest first
 * (one per set bit of `size`). At most log2(size)+1 values; this is all the backend stores to append.
 * Adapters persist peaks as decimal strings.
 */
export interface Frontier {
  readonly size: number;
  readonly peaks: readonly bigint[];
}

export const EMPTY_FRONTIER: Frontier = { size: 0, peaks: [] };

function popcount(n: number): number {
  let count = 0;
  for (let s = n; s > 0; s = Math.floor(s / 2)) count += s % 2;
  return count;
}

/** Root of the tree described by a frontier: the peaks folded from the right (equals RFC 6962 MTH). */
function frontierRoot(frontier: Frontier, hashNode: HashNode): bigint {
  let root: bigint | undefined;
  for (let i = frontier.peaks.length - 1; i >= 0; i--) {
    const peak = frontier.peaks[i] as bigint;
    root = root === undefined ? peak : hashNode(peak, root);
  }
  return root ?? EMPTY_ROOT;
}

// >>> PROTECTED P-9: append-only tree. See docs/constraints.md §3. Do not edit without owner approval.
/**
 * Append one leaf hash. Pure: returns a new frontier and the new root; the input is not modified.
 * Cost: one node hash per trailing 1-bit of the old size (amortised 1), plus log2(n) to fold the root.
 * Throws RangeError if the frontier is not a valid frontier (corrupt storage must not extend the log).
 */
export function appendLeaf(
  frontier: Frontier,
  leafHash: bigint,
  hashNode: HashNode,
): { frontier: Frontier; root: bigint } {
  if (
    !Number.isSafeInteger(frontier.size) ||
    frontier.size < 0 ||
    frontier.peaks.length !== popcount(frontier.size)
  ) {
    throw new RangeError('frontier does not match its size');
  }
  const peaks = frontier.peaks.slice();
  let carry = leafHash;
  // Every trailing 1-bit of the size is a perfect subtree as tall as the carry: merge it in on the left.
  for (let s = frontier.size; s % 2 === 1; s = Math.floor(s / 2)) {
    carry = hashNode(peaks.pop() as bigint, carry);
  }
  peaks.push(carry);
  const next: Frontier = { size: frontier.size + 1, peaks };
  return { frontier: next, root: frontierRoot(next, hashNode) };
}
// <<< PROTECTED P-9

/** Largest power of two strictly less than n (RFC 6962 split point). Requires n >= 2. */
export function splitPoint(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/** MTH over leafHashes[start, end), end > start. Recursion depth is log2(end - start). */
export function rootOfRange(
  leafHashes: readonly bigint[],
  start: number,
  end: number,
  hashNode: HashNode,
): bigint {
  if (end - start === 1) return leafHashes[start] as bigint;
  const k = splitPoint(end - start);
  return hashNode(
    rootOfRange(leafHashes, start, start + k, hashNode),
    rootOfRange(leafHashes, start + k, end, hashNode),
  );
}

/** RFC 6962 Merkle Tree Hash of a list of leaf hashes. The empty list gives EMPTY_ROOT (0n). */
export function rootOf(leafHashes: readonly bigint[], hashNode: HashNode): bigint {
  return leafHashes.length === 0 ? EMPTY_ROOT : rootOfRange(leafHashes, 0, leafHashes.length, hashNode);
}
