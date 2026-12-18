// The Poseidon field and the input check, apart from every arity table (B-48). This file imports nothing from
// `poseidon-lite`, so a module that only needs the check does not load a constants table with it. Moved verbatim from
// ./poseidon-chain; `./poseidon` re-exports FIELD_PRIME and POSEIDON_MAX_INPUTS, so `@veil/crypto`'s exports are unchanged.

/** Order of the BN254 scalar field (the field circom works in). */
export const FIELD_PRIME = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Largest number of inputs one Poseidon call takes. */
export const POSEIDON_MAX_INPUTS = 16;

/** Inputs outside [0, p) are rejected: x and x + p must not collide. */
export function assertFieldElements(inputs: readonly bigint[]): void {
  for (const x of inputs) {
    if (typeof x !== 'bigint' || x < 0n || x >= FIELD_PRIME)
      throw new RangeError('poseidon: input is not a field element');
  }
}
