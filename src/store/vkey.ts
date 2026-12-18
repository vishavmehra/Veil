// The verification keys of the schedule-bound circuits, pinned (technical-doc §5.11, constraints §4).
// circuitId = SHA-256 of the bytes `scripts/build-circuits.mjs` writes to `circuits/build/vkey.json` (the parallel circuit,
// schedule_bound.circom) or `circuits/build/vkey_staffed.json` (the staffing-aware circuit, P1 item 3), which is
// `JSON.stringify(vkey, null, 2) + '\n'` (LF, forced by .gitattributes). The files are committed, so they ship in the
// function bundle; the ids below are the ones this app accepts and no other. A proof names its circuit by id and is checked
// against that circuit's key, so a site verifies both kinds whichever one it proves with (BOUND_CIRCUIT).
// A circuit rebuild changes the key and the id: update the id here on purpose (and `static/shared/prover-assets.ts`
// through `npm run stage:prover`). `test/backend/vkey.test.ts` ties the places together.
import type { BoundCircuit } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import type { Vkey } from '../deps';

export const PINNED_CIRCUIT_ID = 'ac1b37ef267169c2291aace0e631a0f6ae1d019083213b4dfcae916f3ccff045';
/** The staffing-aware circuit (circuits/schedule_bound_staffed.circom). Development setup, like the parallel one. */
export const PINNED_STAFFED_CIRCUIT_ID = 'ead7fa2738ab9d22c989ded8a816ff52117ec87ae110f306f68c1a443ae72712';

/**
 * Which circuit a pinned id is for, so which statement a date verified under it makes (P1 item 3); undefined for any other
 * id. A proof is only ever accepted under a pinned id (`checkGroth` in resolvers/proof.ts), so undefined means a test's fake.
 */
export const circuitOfId = (id: string): BoundCircuit | undefined =>
  id === PINNED_STAFFED_CIRCUIT_ID ? 'staffed' : id === PINNED_CIRCUIT_ID ? 'parallel' : undefined;

/** The id of a parsed key, computed the way the build script names it. */
export const circuitIdOf = (vkey: unknown): string => sha256Hex(JSON.stringify(vkey, null, 2) + '\n');

/** The key, accepted only if it is one of the pinned ones. A key that hashes to anything else is treated as no key at all. */
export function pinnedVkey(vkey: unknown): Vkey | undefined {
  const id = circuitIdOf(vkey);
  return id === PINNED_CIRCUIT_ID || id === PINNED_STAFFED_CIRCUIT_ID ? { vkey, circuitIds: [id] } : undefined;
}

/**
 * The key for `circuitId`. Any id but the staffed one gets the parallel key, whose `circuitIds` then do not include an
 * unknown id, so the caller reports `unknown-circuit` as before.
 */
export async function loadVkeyFromBundle(circuitId: string = PINNED_CIRCUIT_ID): Promise<Vkey | undefined> {
  try {
    // VERIFY IN FORGE: the Forge bundler includes these JSON files in the function bundle (U-15: 3.7 KB each).
    const mod =
      circuitId === PINNED_STAFFED_CIRCUIT_ID
        ? await import('../../circuits/build/vkey_staffed.json')
        : await import('../../circuits/build/vkey.json');
    return pinnedVkey(mod.default); // a key that is not a pinned one is "no key": `no-verification-key`
  } catch {
    return undefined; // not bundled: proof verification then reports the same clear error
  }
}
