import { describe, expect, it } from 'vitest';
import { packLeaf } from '../../packages/core/src/log/leaf';
import type { Leaf } from '../../packages/core/src/types/log';

const LIMIT = 2n ** 248n;

// Deterministic stand-in for SHA-256 truncated to 248 bits.
const fakeSha248 = (s: string): bigint => {
  let h = 7n;
  for (const ch of s) h = (h * 1_000_003n + BigInt(ch.codePointAt(0) ?? 0)) % LIMIT;
  return h;
};

const leaf: Leaf = {
  seq: 41,
  type: 'issue.transitioned',
  subject: 'VEIL-12',
  actorHash: '9876543210',
  sourceAt: 1_765_000_000_000,
  sourceId: 'chg-77',
  digest: '123456789012345678901234567890',
  salt: '00112233445566778899aabbccddeeff',
};

describe('packLeaf', () => {
  it('packs the eight fields in the fixed order seq, type, subject, actorHash, sourceAt, sourceId, digest, salt', () => {
    expect(packLeaf(leaf, fakeSha248)).toEqual([
      41n,
      fakeSha248('issue.transitioned'),
      fakeSha248('VEIL-12'),
      fakeSha248('9876543210'),
      1_765_000_000_000n,
      fakeSha248('chg-77'),
      123456789012345678901234567890n,
      fakeSha248('00112233445566778899aabbccddeeff'),
    ]);
  });

  it('hashes strings in field order, once each, and never the integers or the digest', () => {
    const seen: string[] = [];
    packLeaf(leaf, (s) => {
      seen.push(s);
      return fakeSha248(s);
    });
    expect(seen).toEqual([
      'issue.transitioned',
      'VEIL-12',
      '9876543210',
      'chg-77',
      '00112233445566778899aabbccddeeff',
    ]);
  });

  it('is deterministic and changing one field changes only its position', () => {
    const base = packLeaf(leaf, fakeSha248);
    expect(packLeaf({ ...leaf }, fakeSha248)).toEqual(base);
    const variants: Array<[number, Leaf]> = [
      [0, { ...leaf, seq: 42 }],
      [1, { ...leaf, type: 'issue.created' }],
      [2, { ...leaf, subject: 'VEIL-13' }],
      [3, { ...leaf, actorHash: '1' }],
      [4, { ...leaf, sourceAt: leaf.sourceAt + 1 }],
      [5, { ...leaf, sourceId: 'chg-78' }],
      [6, { ...leaf, digest: '5' }],
      [7, { ...leaf, salt: 'ff' }],
    ];
    for (const [pos, changed] of variants) {
      const out = packLeaf(changed, fakeSha248);
      out.forEach((v, i) => (i === pos ? expect(v).not.toBe(base[i]) : expect(v).toBe(base[i])));
    }
  });

  it('rejects integers that are not non-negative safe integers', () => {
    for (const seq of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => packLeaf({ ...leaf, seq }, fakeSha248)).toThrow(RangeError);
    }
    expect(() => packLeaf({ ...leaf, sourceAt: -5 }, fakeSha248)).toThrow(RangeError);
  });

  it('rejects a digest that is not a canonical decimal field element', () => {
    for (const digest of ['', '0x10', '01', '-1', '1.5', ' 7', '1e3']) {
      expect(() => packLeaf({ ...leaf, digest }, fakeSha248)).toThrow(RangeError);
    }
    expect(packLeaf({ ...leaf, digest: '0' }, fakeSha248)[6]).toBe(0n);
  });

  it('rejects an injected string hash that does not fit in 248 bits', () => {
    expect(() => packLeaf(leaf, () => LIMIT)).toThrow(RangeError);
    expect(() => packLeaf(leaf, () => -1n)).toThrow(RangeError);
    expect(packLeaf(leaf, () => LIMIT - 1n)[1]).toBe(LIMIT - 1n);
  });
});
