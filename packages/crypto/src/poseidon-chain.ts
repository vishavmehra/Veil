// The Poseidon pieces the browser's schedule commitment needs, apart from the other fifteen arities (perf-budget-2).
// `poseidon-lite` is CommonJS: whoever imports its entry file gets the constants of all sixteen arities (about 430 kB of
// gzip in a bundle), so the 16-input hash is taken from its own file. `poseidonChain` calls only the 16-input hash (the salt or
// the running hash, then fifteen values), so the chunk that builds a commitment loads one table instead of sixteen.
// The checks and the arithmetic are the ones `poseidon` in ./poseidon applies to 16 inputs; test/crypto/poseidon.vectors.test.ts
// holds both to the same published vectors.
import { poseidon16 } from 'poseidon-lite/poseidon16';
import { assertFieldElements, POSEIDON_MAX_INPUTS } from './poseidon-field';

/** Values per block after the first in `poseidonChain` (one slot holds the running hash). */
const CHAIN_BLOCK = POSEIDON_MAX_INPUTS - 1;

/**
 * The commitment chain of the schedule circuit (spikes/u02-proof/circuits/schedule.circom, PoseidonChain):
 *   h0 = Poseidon(values[0..15])             -- 16 inputs: the salt, then the first 15 values
 *   h(k+1) = Poseidon(h(k), next 15 values)  -- the last block is zero-padded
 * `values[0]` is the salt. The spike's `commit(salt, vs)` equals `poseidonChain([salt, ...vs])`.
 * The padding is unambiguous only because the circuit fixes the length; callers must fix it too.
 * At least one value after the salt is required (the circuit has no empty chain).
 */
export function poseidonChain(values: readonly bigint[]): bigint {
  const [salt, ...rest] = values;
  if (salt === undefined || rest.length === 0)
    throw new RangeError('poseidonChain: need a salt and at least one value');
  let h = salt;
  for (let k = 0; k * CHAIN_BLOCK < rest.length; k++) {
    const block = rest.slice(k * CHAIN_BLOCK, (k + 1) * CHAIN_BLOCK);
    while (block.length < CHAIN_BLOCK) block.push(0n);
    const inputs = [h, ...block];
    assertFieldElements(inputs);
    h = poseidon16(inputs);
  }
  return h;
}
