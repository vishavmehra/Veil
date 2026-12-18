// AT-02: any alteration of a leaf, a path, the order of leaves or the length of a proof makes verification fail.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as tree from '../../packages/core/src/log/tree';
import { appendLeaf, EMPTY_FRONTIER, rootOf } from '../../packages/core/src/log/tree';
import {
  proveConsistency,
  proveInclusion,
  verifyConsistency,
  verifyInclusion,
} from '../../packages/core/src/log/proofs';
import { fakeHashLeaf, fakeHashNode as H, FAKE_MODULUS } from '../helpers/fake-log-hash';

const N = 13;
const leaves = Array.from({ length: N }, (_, i) => BigInt(1000 + i * 7919));
const root = rootOf(leaves, H);

describe('inclusion tamper', () => {
  const idx = 6;
  const proof = proveInclusion(leaves, idx, N, H);
  const leaf = leaves[idx] as bigint;

  it('accepts the genuine proof (control)', () => {
    expect(proof.path.length).toBeGreaterThan(1);
    expect(verifyInclusion(leaf, proof, root, H)).toBe(true);
  });

  it('rejects a changed leaf hash', () => {
    expect(verifyInclusion(leaf + 1n, proof, root, H)).toBe(false);
    expect(verifyInclusion(0n, proof, root, H)).toBe(false);
  });

  it('rejects a changed root', () => {
    expect(verifyInclusion(leaf, proof, root + 1n, H)).toBe(false);
  });

  it('rejects a changed element at every path position', () => {
    proof.path.forEach((p, i) => {
      const path = proof.path.slice();
      path[i] = (BigInt(p) + 1n).toString();
      expect(verifyInclusion(leaf, { ...proof, path }, root, H), `path[${i}]`).toBe(false);
    });
  });

  it('rejects a truncated, extended or reordered proof', () => {
    expect(verifyInclusion(leaf, { ...proof, path: proof.path.slice(1) }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, path: proof.path.slice(0, -1) }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, path: [] }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, path: [...proof.path, '5'] }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, path: [...proof.path].reverse() }, root, H)).toBe(false);
  });

  it('rejects a wrong seq or size', () => {
    expect(verifyInclusion(leaf, { ...proof, seq: idx + 1 }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, seq: idx - 1 }, root, H)).toBe(false);
    // Sizes that change the shape of the path fail. (Sizes 9..16 give the same shape for leaf 6, so the
    // verifier cannot tell them apart; the caller must compare proof.size with the head the root came from.)
    expect(verifyInclusion(leaf, { ...proof, size: 17 }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, size: 8 }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, seq: N }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, seq: -1 }, root, H)).toBe(false);
    expect(verifyInclusion(leaf, { ...proof, seq: 1.5 }, root, H)).toBe(false);
  });

  it('rejects path elements that are not canonical decimal strings', () => {
    const first = proof.path[0] as string;
    for (const bad of [
      '',
      '0x' + BigInt(first).toString(16),
      '0' + first,
      '-' + first,
      first + '.0',
      ' ' + first,
    ]) {
      const path = [bad, ...proof.path.slice(1)];
      expect(verifyInclusion(leaf, { ...proof, path }, root, H), JSON.stringify(bad)).toBe(false);
    }
    // A number that prints as the right digits must not slip through as a path element.
    const sneaky = [Number(first), ...proof.path.slice(1)] as unknown as string[];
    expect(verifyInclusion(leaf, { ...proof, path: sneaky }, root, H)).toBe(false);
  });

  it('rejects the proof against a log where two leaves were swapped', () => {
    for (const [i, j] of [
      [0, 1],
      [2, 9],
      [5, 12],
      [3, 4],
    ] as const) {
      const swapped = leaves.slice();
      [swapped[i], swapped[j]] = [swapped[j] as bigint, swapped[i] as bigint];
      const swappedRoot = rootOf(swapped, H);
      expect(swappedRoot, `swap ${i},${j}`).not.toBe(root);
      // The old proof for leaf i must not verify against the swapped log, and vice versa.
      const old = proveInclusion(leaves, i, N, H);
      expect(verifyInclusion(leaves[i] as bigint, old, swappedRoot, H)).toBe(false);
      const fresh = proveInclusion(swapped, i, N, H);
      expect(verifyInclusion(leaves[i] as bigint, fresh, root, H)).toBe(false);
    }
  });
});

describe('consistency tamper', () => {
  const from = 5;
  const to = N;
  const proof = proveConsistency(leaves, from, to, H);
  const fromRoot = rootOf(leaves.slice(0, from), H);

  it('accepts the genuine proof (control)', () => {
    expect(proof.path.length).toBeGreaterThan(1);
    expect(verifyConsistency(fromRoot, root, proof, H)).toBe(true);
  });

  it('rejects a changed element at every path position', () => {
    proof.path.forEach((p, i) => {
      const path = proof.path.slice();
      path[i] = (BigInt(p) + 1n).toString();
      expect(verifyConsistency(fromRoot, root, { ...proof, path }, H), `path[${i}]`).toBe(false);
    });
  });

  it('rejects truncated and extended proofs', () => {
    expect(verifyConsistency(fromRoot, root, { ...proof, path: proof.path.slice(1) }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, path: proof.path.slice(0, -1) }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, path: [] }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, path: [...proof.path, '5'] }, H)).toBe(false);
  });

  it('rejects wrong roots, swapped roots and a rewritten history', () => {
    expect(verifyConsistency(fromRoot + 1n, root, proof, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root + 1n, proof, H)).toBe(false);
    expect(verifyConsistency(root, fromRoot, proof, H)).toBe(false);
    const rewritten = leaves.slice();
    rewritten[2] = (rewritten[2] as bigint) + 1n; // inside the old prefix
    expect(verifyConsistency(fromRoot, rootOf(rewritten, H), proof, H)).toBe(false);
    expect(verifyConsistency(rootOf(rewritten.slice(0, from), H), root, proof, H)).toBe(false);
  });

  it('rejects wrong sizes', () => {
    expect(verifyConsistency(fromRoot, root, { ...proof, from: from + 1 }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, to: 40 }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, to: from + 1 }, H)).toBe(false);
    expect(verifyConsistency(fromRoot, root, { ...proof, from: to, to: from }, H)).toBe(false);
  });

  it('rejects non-empty proofs and wrong roots at the edge cases', () => {
    expect(verifyConsistency(0n, root, { from: 0, to: N, path: [] }, H)).toBe(true);
    expect(verifyConsistency(0n, root, { from: 0, to: N, path: ['1'] }, H)).toBe(false);
    expect(verifyConsistency(5n, root, { from: 0, to: N, path: [] }, H)).toBe(false); // empty-tree root is 0n
    expect(verifyConsistency(root, root, { from: N, to: N, path: [] }, H)).toBe(true);
    expect(verifyConsistency(root, root, { from: N, to: N, path: ['1'] }, H)).toBe(false);
    expect(verifyConsistency(root, root + 1n, { from: N, to: N, path: [] }, H)).toBe(false);
    expect(verifyConsistency(1n, 1n, { from: 0, to: 0, path: [] }, H)).toBe(false);
    expect(verifyConsistency(0n, 0n, { from: 0, to: 0, path: [] }, H)).toBe(true);
  });

  it('rejects path elements that are not canonical decimal strings', () => {
    const path = ['0x1', ...proof.path.slice(1)];
    expect(verifyConsistency(fromRoot, root, { ...proof, path }, H)).toBe(false);
  });
});

describe('domain separation and append-only (P-9)', () => {
  it('leaf hash and node hash of the same inputs differ', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: FAKE_MODULUS - 1n }),
        fc.bigInt({ min: 0n, max: FAKE_MODULUS - 1n }),
        (a, b) => fakeHashLeaf([a, b]) !== H(a, b),
      ),
      { numRuns: 200, seed: 9 },
    );
  });

  it('exports no update, delete or in-place mutation for the tree', () => {
    const names = Object.keys(tree);
    expect(
      names.filter((n) => /update|delete|remove|set|replace|truncate|rewrite|pop|splice/i.test(n)),
    ).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['appendLeaf', 'rootOf', 'EMPTY_FRONTIER', 'EMPTY_ROOT']));
  });

  it('appending never changes the root of an earlier prefix', () => {
    let f = EMPTY_FRONTIER;
    const roots: bigint[] = [];
    for (const leaf of leaves) {
      const out = appendLeaf(f, leaf, H);
      f = out.frontier;
      roots.push(out.root);
    }
    roots.forEach((r, i) => expect(r).toBe(rootOf(leaves.slice(0, i + 1), H)));
  });
});
