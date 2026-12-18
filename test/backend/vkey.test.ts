// The verification key is pinned: the id in source, the id the build wrote, the id the browser pins and the bytes of
// the bundled file are one value (technical-doc §5.11). Any other key is "no key", so a proof can only ever be
// checked against the circuit this app was built with.
import { describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import circuitIdText from '../../circuits/build/circuitId.txt?raw';
import staffedIdText from '../../circuits/build/circuitId_staffed.txt?raw';
import vkey from '../../circuits/build/vkey.json';
import vkeyText from '../../circuits/build/vkey.json?raw';
import staffedVkey from '../../circuits/build/vkey_staffed.json';
import staffedVkeyText from '../../circuits/build/vkey_staffed.json?raw';
import { PROVER_FILES } from '../../static/shared/prover-assets';
import { circuitIdOf, circuitOfId, loadVkeyFromBundle, PINNED_CIRCUIT_ID, PINNED_STAFFED_CIRCUIT_ID, pinnedVkey } from '../../src/store/vkey';

describe('the pinned verification key', () => {
  it('is the id the build wrote, the id the browser pins and the hash of the file bytes', () => {
    expect(PINNED_CIRCUIT_ID).toMatch(/^[0-9a-f]{64}$/);
    expect(circuitIdText.trim()).toBe(PINNED_CIRCUIT_ID);
    expect(sha256Hex(vkeyText)).toBe(PINNED_CIRCUIT_ID);
  });

  // P1 item 3: one circuit's files are staged (two sets do not fit the resource). They must be the one the backend commits
  // plans for, or every proof the browser makes would carry a commitment no leaf has.
  it('the browser pins the files of the circuit BOUND_CIRCUIT names, under that circuit\'s pinned id', () => {
    expect(PROVER_FILES.circuit).toBe(BOUND_CIRCUIT);
    expect(PROVER_FILES.vkeySha256).toBe(BOUND_CIRCUIT === 'staffed' ? PINNED_STAFFED_CIRCUIT_ID : PINNED_CIRCUIT_ID);
  });

  it('is recomputed from the parsed key by the build script layout (2-space JSON, one trailing LF)', () => {
    expect(circuitIdOf(vkey)).toBe(PINNED_CIRCUIT_ID);
  });

  it('loads from the bundle under exactly one accepted id', async () => {
    const loaded = await loadVkeyFromBundle();
    expect(loaded?.circuitIds).toEqual([PINNED_CIRCUIT_ID]);
    expect(loaded?.vkey).toEqual(vkey);
  });

  it('treats a key that is not the pinned one as no key', () => {
    expect(pinnedVkey({ ...vkey, IC: [...vkey.IC].reverse() })).toBeUndefined();
    expect(pinnedVkey({ ...vkey, nPublic: 5 })).toBeUndefined();
    expect(pinnedVkey({})).toBeUndefined();
    expect(pinnedVkey(vkey)?.circuitIds).toEqual([PINNED_CIRCUIT_ID]);
  });
});

describe('the pinned staffed verification key (P1 item 3)', () => {
  it('is the id the build wrote and the hash of the file bytes, and is not the parallel id', () => {
    expect(PINNED_STAFFED_CIRCUIT_ID).toMatch(/^[0-9a-f]{64}$/);
    expect(PINNED_STAFFED_CIRCUIT_ID).not.toBe(PINNED_CIRCUIT_ID);
    expect(staffedIdText.trim()).toBe(PINNED_STAFFED_CIRCUIT_ID);
    expect(sha256Hex(staffedVkeyText)).toBe(PINNED_STAFFED_CIRCUIT_ID);
    expect(circuitIdOf(staffedVkey)).toBe(PINNED_STAFFED_CIRCUIT_ID);
  });

  it('loads for its own id only, under exactly that id', async () => {
    const loaded = await loadVkeyFromBundle(PINNED_STAFFED_CIRCUIT_ID);
    expect(loaded?.circuitIds).toEqual([PINNED_STAFFED_CIRCUIT_ID]);
    expect(loaded?.vkey).toEqual(staffedVkey);
    expect(pinnedVkey(staffedVkey)?.circuitIds).toEqual([PINNED_STAFFED_CIRCUIT_ID]);
  });

  it('names the circuit of each pinned id, and no circuit for any other id', () => {
    expect(circuitOfId(PINNED_CIRCUIT_ID)).toBe('parallel');
    expect(circuitOfId(PINNED_STAFFED_CIRCUIT_ID)).toBe('staffed');
    expect(circuitOfId('f'.repeat(64))).toBeUndefined();
    expect(circuitOfId('')).toBeUndefined();
  });

  it('an unknown id gets the parallel key, whose ids do not include it (the caller says unknown-circuit)', async () => {
    const loaded = await loadVkeyFromBundle('f'.repeat(64));
    expect(loaded?.circuitIds).toEqual([PINNED_CIRCUIT_ID]);
    expect(loaded?.circuitIds).not.toContain('f'.repeat(64));
  });
});
