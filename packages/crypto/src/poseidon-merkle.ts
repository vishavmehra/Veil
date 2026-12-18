// The two Poseidon hashes a log check needs, apart from the other fourteen arities (B-48).
// `poseidon-lite` is CommonJS: whoever reaches the generic `poseidon` in ./poseidon gets the constants of all sixteen
// arities (about 380 kB of gzip in a bundle), because that function picks its table by the number of inputs at run time.
// A node hash always has three inputs and a packed leaf always has nine (the 0 and the eight fields `packLeaf` returns), so
// each takes its own table from its own file and the browser pages that only check a log or a file load two tables.
// The checks and the arithmetic are the ones `hashNode` and `hashLeaf` in ./poseidon apply to those sizes;
// test/crypto/poseidon.merkle.test.ts holds the two pairs equal.
import { poseidon3 } from 'poseidon-lite/poseidon3';
import { poseidon9 } from 'poseidon-lite/poseidon9';
import { assertFieldElements } from './poseidon-field';

/** Fields in a packed leaf (`packLeaf` in @veil/core returns exactly this many). */
export const PACKED_LEAF_FIELDS = 8;

/** Merkle node hash: Poseidon(1, left, right). */
export function hashNode(left: bigint, right: bigint): bigint {
  const inputs = [1n, left, right];
  assertFieldElements(inputs);
  return poseidon3(inputs);
}

/** Leaf hash of a packed leaf: Poseidon(0, fields...) for exactly eight fields; the same value as `hashLeaf` gives for them. */
export function hashPackedLeaf(fields: readonly bigint[]): bigint {
  if (fields.length !== PACKED_LEAF_FIELDS)
    throw new RangeError(`hashPackedLeaf: ${fields.length} fields, need ${PACKED_LEAF_FIELDS}`);
  const inputs = [0n, ...fields];
  assertFieldElements(inputs);
  return poseidon9(inputs);
}
