// P2 range proof (docs/plans/p2-process-absence-proofs.md §2): every leaf of [from, to) under a root, with the hashes of
// the subtrees outside it. Structure tests with the toy hash of test/helpers; real Poseidon runs in test/backend.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { proveRange, verifyRange } from '../../packages/core/src/log/range';
import { rootOf } from '../../packages/core/src/log/tree';
import { fakeHashNode as H } from '../helpers/fake-log-hash';

const hashesOf = (n: number): bigint[] => Array.from({ length: n }, (_, i) => BigInt(1000 + i * 7));
const pathLimit = (size: number): number => 2 * Math.ceil(Math.log2(Math.max(size, 2)));

describe('proveRange and verifyRange', () => {
  it('accept every range of every log up to 20 leaves, and the path stays short (control)', () => {
    for (let size = 1; size <= 20; size++) {
      const hashes = hashesOf(size);
      const root = rootOf(hashes, H);
      for (let from = 0; from < size; from++) {
        for (let to = from + 1; to <= size; to++) {
          const path = proveRange(hashes, from, to, size, H);
          expect(path.length, `${size} [${from},${to})`).toBeLessThanOrEqual(pathLimit(size));
          expect(verifyRange(hashes.slice(from, to), from, to, size, path, root, H), `${size} [${from},${to})`).toBe(true);
        }
      }
    }
  });

  it('a range that is the whole log needs no path; a one-leaf range is an ordinary inclusion path', () => {
    const hashes = hashesOf(11);
    expect(proveRange(hashes, 0, 11, 11, H)).toEqual([]);
    expect(proveRange(hashes, 4, 5, 11, H).length).toBeGreaterThan(0);
  });

  it('proves against an older size of the same log (a head the verifier pinned earlier)', () => {
    const hashes = hashesOf(13);
    const root9 = rootOf(hashes.slice(0, 9), H);
    const path = proveRange(hashes, 3, 7, 9, H);
    expect(verifyRange(hashes.slice(3, 7), 3, 7, 9, path, root9, H)).toBe(true);
  });

  describe('rejects', () => {
    const size = 12;
    const hashes = hashesOf(size);
    const root = rootOf(hashes, H);
    const from = 3;
    const to = 8;
    const path = proveRange(hashes, from, to, size, H);
    const range = hashes.slice(from, to);
    const ok = (r: bigint[], f = from, t = to, s = size, p: string[] = path, rt = root): boolean =>
      verifyRange(r, f, t, s, p, rt, H);

    it('the control case', () => {
      expect(ok(range)).toBe(true);
    });

    it('a changed, swapped, dropped or added leaf hash inside the range', () => {
      expect(ok([...range.slice(0, 2), 5n, ...range.slice(3)])).toBe(false);
      expect(ok([range[1] as bigint, range[0] as bigint, ...range.slice(2)])).toBe(false);
      expect(ok(range.slice(1))).toBe(false); // one fewer than the range says
      expect(ok([...range, 9n])).toBe(false); // one more
      expect(ok([...range.slice(0, 2), ...range.slice(3)])).toBe(false); // a leaf skipped, the count now short by one
    });

    it('the same leaves claimed at another position, or under another root', () => {
      expect(ok(range, from + 1, to + 1)).toBe(false);
      expect(ok(range, from - 1, to - 1)).toBe(false);
      expect(ok(range, from, to, size, path, root + 1n)).toBe(false);
      // The (size, root) pair must be a real head. A subtree outside the range is an opaque hash, so the same path reads
      // as the same root under any size that leaves the range's shape alone (size 12 and 13 here): the verifier takes
      // both from one signed head, as `verifyProcessProof` does, and never from the prover.
      expect(ok(range, from, to, size + 1, path, rootOf(hashesOf(size + 1), H))).toBe(false);
    });

    it('a changed, missing, extra, reordered or non-canonical path element', () => {
      expect(ok(range, from, to, size, path.map((p, i) => (i === 0 ? String(BigInt(p) + 1n) : p)))).toBe(false);
      expect(ok(range, from, to, size, path.slice(1))).toBe(false);
      expect(ok(range, from, to, size, [...path, '5'])).toBe(false);
      expect(ok(range, from, to, size, [...path].reverse())).toBe(false);
      expect(ok(range, from, to, size, path.map((p, i) => (i === 0 ? `0${p}` : p)))).toBe(false);
      expect(ok(range, from, to, size, path.map((p, i) => (i === 0 ? `0x${BigInt(p).toString(16)}` : p)))).toBe(false);
    });

    it('a range that is empty, backwards, beyond the log, or has a bad count', () => {
      expect(verifyRange([], 4, 4, size, path, root, H)).toBe(false);
      expect(verifyRange(range, 8, 3, size, path, root, H)).toBe(false);
      expect(verifyRange(hashes.slice(10, 14), 10, 14, size, [], root, H)).toBe(false);
      expect(verifyRange(range, from, to, 0, path, root, H)).toBe(false);
      expect(verifyRange(range, 1.5, 6.5, size, path, root, H)).toBe(false);
      expect(verifyRange(range, -1, 4, size, path, root, H)).toBe(false);
    });
  });

  it('refuses to build a proof for a bad request (RangeError), so a bad range never yields a path', () => {
    const hashes = hashesOf(6);
    expect(() => proveRange(hashes, 2, 2, 6, H)).toThrow(RangeError);
    expect(() => proveRange(hashes, 4, 3, 6, H)).toThrow(RangeError);
    expect(() => proveRange(hashes, 0, 7, 6, H)).toThrow(RangeError);
    expect(() => proveRange(hashes, 0, 3, 9, H)).toThrow(RangeError); // size beyond the hashes held
    expect(() => proveRange(hashes, -1, 3, 6, H)).toThrow(RangeError);
  });

  it('property: any genuine range verifies, and changing any one thing about it does not', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        (size, a, b, c) => {
          const hashes = hashesOf(size);
          const root = rootOf(hashes, H);
          const from = a % size;
          const to = from + 1 + (b % (size - from));
          const path = proveRange(hashes, from, to, size, H);
          const range = hashes.slice(from, to);
          expect(verifyRange(range, from, to, size, path, root, H)).toBe(true);
          const at = c % range.length;
          const bent = range.map((h, i) => (i === at ? h + 1n : h));
          expect(verifyRange(bent, from, to, size, path, root, H)).toBe(false);
          if (path.length > 0) {
            const idx = c % path.length;
            const bentPath = path.map((p, i) => (i === idx ? String(BigInt(p) + 1n) : p));
            expect(verifyRange(range, from, to, size, bentPath, root, H)).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
