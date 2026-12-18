// AT-01: the frontier root equals the RFC 6962 root; inclusion and consistency proofs verify.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FRONTIER,
  EMPTY_ROOT,
  appendLeaf,
  rootOf,
  type Frontier,
} from '../../packages/core/src/log/tree';
import {
  proveConsistency,
  proveInclusion,
  verifyConsistency,
  verifyInclusion,
} from '../../packages/core/src/log/proofs';
import { fakeHashNode as H, FAKE_MODULUS } from '../helpers/fake-log-hash';

const leafHashes = (n: number) =>
  fc.array(fc.bigInt({ min: 0n, max: FAKE_MODULUS - 1n }), { minLength: n, maxLength: n });

const popcount = (n: number): number => (n === 0 ? 0 : (n % 2) + popcount(Math.floor(n / 2)));

describe('rootOf (RFC 6962 tree shape)', () => {
  it('defines the empty tree root as 0n and a one-leaf root as the leaf hash', () => {
    expect(EMPTY_ROOT).toBe(0n);
    expect(rootOf([], H)).toBe(0n);
    expect(rootOf([7n], H)).toBe(7n);
  });

  it('splits at the largest power of two below n', () => {
    const [a, b, c, d, e, f] = [1n, 2n, 3n, 4n, 5n, 6n];
    expect(rootOf([a, b], H)).toBe(H(a, b));
    expect(rootOf([a, b, c], H)).toBe(H(H(a, b), c));
    expect(rootOf([a, b, c, d], H)).toBe(H(H(a, b), H(c, d)));
    expect(rootOf([a, b, c, d, e], H)).toBe(H(H(H(a, b), H(c, d)), e));
    expect(rootOf([a, b, c, d, e, f], H)).toBe(H(H(H(a, b), H(c, d)), H(e, f)));
  });
});

describe('appendLeaf frontier', () => {
  it('matches rootOf after every append and keeps popcount(size) peaks (1,000 random leaves)', async () => {
    await fc.assert(
      fc.property(leafHashes(1000), (leaves) => {
        let f: Frontier = EMPTY_FRONTIER;
        leaves.forEach((leaf, i) => {
          const out = appendLeaf(f, leaf, H);
          f = out.frontier;
          expect(f.size).toBe(i + 1);
          expect(f.peaks.length).toBe(popcount(i + 1));
          // Comparing at every size is quadratic; check every size up to 70, then a stride, then the end.
          if (i < 70 || i % 13 === 0 || i === leaves.length - 1) {
            expect(out.root).toBe(rootOf(leaves.slice(0, i + 1), H));
          }
        });
      }),
      { numRuns: 3, seed: 6962 },
    );
  });

  it('does not mutate the frontier it is given', () => {
    const f0: Frontier = Object.freeze({ size: 3, peaks: Object.freeze([11n, 12n]) });
    const before = JSON.stringify([f0.size, f0.peaks.map(String)]);
    appendLeaf(f0, 99n, H);
    expect(JSON.stringify([f0.size, f0.peaks.map(String)])).toBe(before);
  });

  it('rejects a frontier whose peak count does not match its size', () => {
    expect(() => appendLeaf({ size: 3, peaks: [1n] }, 5n, H)).toThrow(RangeError);
    expect(() => appendLeaf({ size: 0, peaks: [1n] }, 5n, H)).toThrow(RangeError);
    expect(() => appendLeaf({ size: -1, peaks: [] }, 5n, H)).toThrow(RangeError);
  });
});

describe('inclusion proofs', () => {
  it('verify for every index of every size up to 20', async () => {
    await fc.assert(
      fc.property(leafHashes(20), (leaves) => {
        for (let size = 1; size <= 20; size++) {
          const root = rootOf(leaves.slice(0, size), H);
          for (let i = 0; i < size; i++) {
            const proof = proveInclusion(leaves, i, size, H);
            expect(proof).toMatchObject({ seq: i, size });
            expect(verifyInclusion(leaves[i] as bigint, proof, root, H)).toBe(true);
          }
        }
      }),
      { numRuns: 2, seed: 9162 },
    );
  });

  it('verify for random indices and sizes in a 1,000-leaf log', async () => {
    await fc.assert(
      fc.property(
        leafHashes(1000),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 1000 }), fc.nat()), { minLength: 50, maxLength: 50 }),
        (leaves, picks) => {
          for (const [size, r] of picks) {
            const i = r % size;
            const proof = proveInclusion(leaves, i, size, H);
            expect(verifyInclusion(leaves[i] as bigint, proof, rootOf(leaves.slice(0, size), H), H)).toBe(
              true,
            );
          }
        },
      ),
      { numRuns: 2, seed: 77 },
    );
  });

  it('refuses to prove out-of-range requests', () => {
    expect(() => proveInclusion([1n, 2n], 2, 2, H)).toThrow(RangeError);
    expect(() => proveInclusion([1n, 2n], 0, 3, H)).toThrow(RangeError);
    expect(() => proveInclusion([1n, 2n], -1, 2, H)).toThrow(RangeError);
    expect(() => proveInclusion([], 0, 0, H)).toThrow(RangeError);
  });
});

describe('consistency proofs', () => {
  it('verify for every pair 0 <= from <= to <= 20', async () => {
    await fc.assert(
      fc.property(leafHashes(20), (leaves) => {
        for (let to = 0; to <= 20; to++) {
          for (let from = 0; from <= to; from++) {
            const proof = proveConsistency(leaves, from, to, H);
            expect(proof).toMatchObject({ from, to });
            const ok = verifyConsistency(
              rootOf(leaves.slice(0, from), H),
              rootOf(leaves.slice(0, to), H),
              proof,
              H,
            );
            expect(ok, `from=${from} to=${to}`).toBe(true);
          }
        }
      }),
      { numRuns: 2, seed: 1 },
    );
  });

  it('verify for 50 random pairs in a 1,000-leaf log', async () => {
    await fc.assert(
      fc.property(
        leafHashes(1000),
        fc.array(fc.tuple(fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 1000 })), {
          minLength: 50,
          maxLength: 50,
        }),
        (leaves, pairs) => {
          for (const [x, y] of pairs) {
            const from = Math.min(x, y);
            const to = Math.max(x, y);
            const proof = proveConsistency(leaves, from, to, H);
            const ok = verifyConsistency(
              rootOf(leaves.slice(0, from), H),
              rootOf(leaves.slice(0, to), H),
              proof,
              H,
            );
            expect(ok, `from=${from} to=${to}`).toBe(true);
          }
        },
      ),
      { numRuns: 2, seed: 4 },
    );
  });

  it('uses an empty proof for from = 0 and from = to (RFC edge cases)', () => {
    const leaves = [1n, 2n, 3n, 4n, 5n];
    expect(proveConsistency(leaves, 0, 5, H).path).toEqual([]);
    expect(proveConsistency(leaves, 3, 3, H).path).toEqual([]);
    expect(proveConsistency(leaves, 0, 0, H).path).toEqual([]);
    expect(proveConsistency(leaves, 4, 5, H).path.length).toBeGreaterThan(0);
  });

  it('refuses to prove out-of-range requests', () => {
    expect(() => proveConsistency([1n, 2n], 2, 1, H)).toThrow(RangeError);
    expect(() => proveConsistency([1n, 2n], 0, 3, H)).toThrow(RangeError);
    expect(() => proveConsistency([1n, 2n], -1, 2, H)).toThrow(RangeError);
  });
});
