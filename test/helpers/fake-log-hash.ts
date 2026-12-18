// Deterministic stand-in for Poseidon, for log structure tests only. It is a toy sponge over a 64-bit prime
// field with a distinct domain constant for leaves (0) and nodes (1), so it has the same shape as the real
// leaf = Poseidon(0, fields...) and node = Poseidon(1, l, r). Not collision resistant; never use outside tests.
import type { HashLeaf, HashNode } from '../../packages/core/src/log/hash';

export const FAKE_MODULUS = 2n ** 64n - 59n;

const permute = (s: bigint): bigint => (s * s * s + 0x9e3779b97f4a7c15n) % FAKE_MODULUS;

function sponge(domain: bigint, inputs: readonly bigint[]): bigint {
  let s = permute(domain);
  for (const x of inputs) s = permute((s + x) % FAKE_MODULUS);
  return s;
}

export const fakeHashLeaf: HashLeaf = (fields) => sponge(0n, fields);
export const fakeHashNode: HashNode = (left, right) => sponge(1n, [left, right]);
