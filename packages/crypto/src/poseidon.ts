// Poseidon over the BN254 scalar field (technical-doc §5.7), via poseidon-lite.
// Hand-written primitives are banned: this file only fixes the domain separation and the input checks.
import {
  poseidon1,
  poseidon2,
  poseidon3,
  poseidon4,
  poseidon5,
  poseidon6,
  poseidon7,
  poseidon8,
  poseidon9,
  poseidon10,
  poseidon11,
  poseidon12,
  poseidon13,
  poseidon14,
  poseidon15,
  poseidon16,
} from 'poseidon-lite';
import { assertFieldElements, POSEIDON_MAX_INPUTS } from './poseidon-field';

// The field order and the input limit live in ./poseidon-field, the commitment chain in ./poseidon-chain (one arity, not
// sixteen) and the node hash in ./poseidon-merkle (two arities with the packed leaf hash), so that a bundle that needs one
// of them does not load the table of every arity through BY_ARITY below.
export { FIELD_PRIME, POSEIDON_MAX_INPUTS } from './poseidon-field';
export { poseidonChain } from './poseidon-chain';
export { hashNode, hashPackedLeaf, PACKED_LEAF_FIELDS } from './poseidon-merkle';

type PoseidonFn = (inputs: (bigint | number | string)[]) => bigint;
// Index = number of inputs - 1.
const BY_ARITY: readonly PoseidonFn[] = [
  poseidon1,
  poseidon2,
  poseidon3,
  poseidon4,
  poseidon5,
  poseidon6,
  poseidon7,
  poseidon8,
  poseidon9,
  poseidon10,
  poseidon11,
  poseidon12,
  poseidon13,
  poseidon14,
  poseidon15,
  poseidon16,
];

/** Poseidon of 1 to 16 field elements. Inputs outside [0, p) are rejected: x and x + p must not collide. */
export function poseidon(inputs: readonly bigint[]): bigint {
  const fn = BY_ARITY[inputs.length - 1];
  if (fn === undefined)
    throw new RangeError(`poseidon: ${inputs.length} inputs, need 1 to ${POSEIDON_MAX_INPUTS}`);
  assertFieldElements(inputs);
  return fn([...inputs]);
}

/** Merkle leaf hash: Poseidon(0, fields...). At most 15 fields. */
export function hashLeaf(fields: readonly bigint[]): bigint {
  return poseidon([0n, ...fields]);
}
