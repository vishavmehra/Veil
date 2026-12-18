// Hash function types for the witness log (technical-doc §5.7). Core imports no hash package: the real
// Poseidon lives in packages/crypto and is passed in; tests pass a toy sponge.

// >>> PROTECTED P-9: hash domain separation. See docs/constraints.md §3. Do not edit without owner approval.
/**
 * Leaf hash: Poseidon(0, fields...). Takes the packed leaf fields (see `packLeaf`).
 * The leading domain constant 0 is applied by the implementation in packages/crypto.
 */
export type HashLeaf = (fields: bigint[]) => bigint;

/**
 * Interior node hash: Poseidon(1, left, right). The leading domain constant 1 is applied by the
 * implementation in packages/crypto. Leaves and nodes MUST NOT share a function: with the same prefix a
 * node could be passed off as a leaf (a second-preimage attack on the tree).
 */
export type HashNode = (left: bigint, right: bigint) => bigint;
// <<< PROTECTED P-9

/**
 * Parse a canonical decimal field element ("0", "17", never "017", "0x11", "-1", " 1", "1.0").
 * Returns undefined for anything else, so a proof element has exactly one accepted spelling.
 * The field modulus is not known here; range checking is the hash implementation's job.
 */
export function parseFieldDecimal(s: string): bigint | undefined {
  return typeof s === 'string' && /^(0|[1-9][0-9]*)$/.test(s) ? BigInt(s) : undefined;
}
