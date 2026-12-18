// P-10: head pinning (technical-doc §5.8).
import { describe, expect, it } from 'vitest';
import { checkHead, HEAD_SIGNED_FIELDS, headSigningFields } from '../../packages/core/src/log/head';
import { proveConsistency } from '../../packages/core/src/log/proofs';
import { rootOf } from '../../packages/core/src/log/tree';
import type { Head } from '../../packages/core/src/types/log';
import { fakeHashNode as H } from '../helpers/fake-log-hash';

const leaves = Array.from({ length: 12 }, (_, i) => BigInt(31 * i + 5));

// Stand-in for Ed25519: a head verifies iff its sig is exactly the tag of its signed fields.
const tag = (h: Pick<Head, 'org' | 'size' | 'root' | 'at'>) => `sig:${h.org}|${h.size}|${h.root}|${h.at}`;
const verifySig = (h: Head): boolean => h.sig === tag(h);

function headAt(size: number, org = 'org-a', at = '2026-12-17T10:00:00Z'): Head {
  const base = { org, size, root: rootOf(leaves.slice(0, size), H).toString(), at };
  return { ...base, sig: tag(base) };
}

describe('checkHead', () => {
  it('pins on first contact', () => {
    const head = headAt(5);
    expect(checkHead(undefined, head, undefined, verifySig, H)).toEqual({ ok: true, pin: head });
  });

  it('accepts the same size and root, keeping the existing pin', () => {
    const pin = headAt(5);
    const again = headAt(5, 'org-a', '2026-12-17T11:00:00Z');
    expect(checkHead(pin, again, undefined, verifySig, H)).toEqual({ ok: true, pin });
  });

  it('rejects the same size with a different root', () => {
    const pin = headAt(5);
    const base = { org: 'org-a', size: 5, root: '12345', at: pin.at };
    const forked: Head = { ...base, sig: tag(base) };
    expect(checkHead(pin, forked, undefined, verifySig, H)).toEqual({ ok: false, reason: 'root-mismatch' });
  });

  it('accepts a bigger head with a valid consistency proof and re-pins to it', () => {
    const pin = headAt(5);
    const head = headAt(12);
    const proof = proveConsistency(leaves, 5, 12, H);
    expect(checkHead(pin, head, proof, verifySig, H)).toEqual({ ok: true, pin: head });
  });

  it('accepts growth from an empty pin with an empty proof', () => {
    const pin = headAt(0);
    const head = headAt(7);
    expect(checkHead(pin, head, proveConsistency(leaves, 0, 7, H), verifySig, H)).toEqual({
      ok: true,
      pin: head,
    });
  });

  it('rejects a bigger head with no proof', () => {
    expect(checkHead(headAt(5), headAt(12), undefined, verifySig, H)).toEqual({
      ok: false,
      reason: 'missing-proof',
    });
  });

  it('rejects a bigger head with a bad proof', () => {
    const pin = headAt(5);
    const head = headAt(12);
    const proof = proveConsistency(leaves, 5, 12, H);
    const corrupted = {
      ...proof,
      path: proof.path.map((p, i) => (i === 0 ? (BigInt(p) + 1n).toString() : p)),
    };
    const truncated = { ...proof, path: proof.path.slice(1) };
    const wrongSizes = { ...proof, from: 4 };
    for (const bad of [corrupted, truncated, wrongSizes, proveConsistency(leaves, 5, 11, H)]) {
      expect(checkHead(pin, head, bad, verifySig, H)).toEqual({ ok: false, reason: 'inconsistent' });
    }
  });

  it('rejects a bigger head on a forked history even with a proof that fits the fork', () => {
    const pin = headAt(5);
    const fork = leaves.slice();
    fork[2] = 999_999n; // rewrites a leaf inside the pinned prefix
    const base = { org: 'org-a', size: 12, root: rootOf(fork, H).toString(), at: pin.at };
    const head: Head = { ...base, sig: tag(base) };
    expect(checkHead(pin, head, proveConsistency(fork, 5, 12, H), verifySig, H)).toEqual({
      ok: false,
      reason: 'inconsistent',
    });
  });

  it('rejects a smaller head as a rollback, with or without a proof', () => {
    const pin = headAt(8);
    const older = headAt(5);
    expect(checkHead(pin, older, undefined, verifySig, H)).toEqual({ ok: false, reason: 'rollback' });
    expect(checkHead(pin, older, proveConsistency(leaves, 5, 8, H), verifySig, H)).toEqual({
      ok: false,
      reason: 'rollback',
    });
  });

  it('rejects a bad signature before anything else, on first contact and with a pin', () => {
    const forged: Head = { ...headAt(5), sig: 'sig:forged' };
    expect(checkHead(undefined, forged, undefined, verifySig, H)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    expect(checkHead(headAt(5), forged, undefined, verifySig, H)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    expect(checkHead(headAt(8), { ...headAt(5), sig: '' }, undefined, verifySig, H)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
  });

  it('rejects a head for a different org than the pin', () => {
    expect(checkHead(headAt(5), headAt(5, 'org-b'), undefined, verifySig, H)).toEqual({
      ok: false,
      reason: 'inconsistent',
    });
  });

  it('rejects a malformed size or root', () => {
    for (const size of [-1, 1.5, Number.NaN]) {
      const base = { org: 'org-a', size, root: '0', at: 'x' };
      expect(checkHead(undefined, { ...base, sig: tag(base) }, undefined, verifySig, H)).toEqual({
        ok: false,
        reason: 'inconsistent',
      });
    }
    const base = { org: 'org-a', size: 12, root: '0x10', at: 'x' };
    expect(
      checkHead(headAt(5), { ...base, sig: tag(base) }, proveConsistency(leaves, 5, 12, H), verifySig, H),
    ).toEqual({
      ok: false,
      reason: 'inconsistent',
    });
  });

  it('does not mutate its inputs', () => {
    const pin = Object.freeze(headAt(5));
    const head = Object.freeze(headAt(12));
    const proof = proveConsistency(leaves, 5, 12, H);
    expect(checkHead(pin, head, proof, verifySig, H).ok).toBe(true);
  });
});

describe('head signing fields', () => {
  it('lists org, size, root, at in that order and leaves out sig', () => {
    expect([...HEAD_SIGNED_FIELDS]).toEqual(['org', 'size', 'root', 'at']);
    const head = headAt(3);
    const fields = headSigningFields(head);
    expect(Object.keys(fields)).toEqual(['org', 'size', 'root', 'at']);
    expect(fields).toEqual({ org: head.org, size: 3, root: head.root, at: head.at });
  });
});
