import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { isUlid, ulid } from '../../packages/core/src/util/ulid';

const ZEROS = new Uint8Array(10);
const ONES = new Uint8Array(10).fill(0xff);
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_TIME = 2 ** 48 - 1;

const decodeTime = (id: string): number => {
  let t = 0n;
  for (const ch of id.slice(0, 10)) t = t * 32n + BigInt(ALPHABET.indexOf(ch));
  return Number(t);
};
const decodeRandom = (id: string): Uint8Array => {
  let r = 0n;
  for (const ch of id.slice(10)) r = r * 32n + BigInt(ALPHABET.indexOf(ch));
  const out = new Uint8Array(10);
  for (let i = 9; i >= 0; i--) {
    out[i] = Number(r & 0xffn);
    r >>= 8n;
  }
  return out;
};

describe('ulid', () => {
  it('has 26 Crockford base32 characters and a first character of at most 7', () => {
    const id = ulid(1_700_000_000_000, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  });

  it('encodes the edge values exactly', () => {
    expect(ulid(0, ZEROS)).toBe('0'.repeat(26));
    expect(ulid(MAX_TIME, ONES)).toBe('7' + 'Z'.repeat(25));
    expect(ulid(1, ZEROS)).toBe('0'.repeat(9) + '1' + '0'.repeat(16));
    expect(ulid(32, ZEROS)).toBe('0'.repeat(8) + '10' + '0'.repeat(16));
    const last = new Uint8Array(10);
    last[9] = 1;
    expect(ulid(0, last)).toBe('0'.repeat(25) + '1');
    last[9] = 32;
    expect(ulid(0, last)).toBe('0'.repeat(24) + '10');
  });

  it('matches the published ULID vector for time 1469918176385', () => {
    expect(ulid(1_469_918_176_385, ZEROS).slice(0, 10)).toBe('01ARYZ6S41');
  });

  it('round-trips time and randomness (property)', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_TIME }),
        fc.uint8Array({ minLength: 10, maxLength: 10 }),
        (t, r) => {
          const id = ulid(t, r);
          expect(isUlid(id)).toBe(true);
          expect(decodeTime(id)).toBe(t);
          expect(decodeRandom(id)).toEqual(r);
        },
      ),
    );
  });

  it('sorts by time: a later time gives a later string (property)', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_TIME - 1 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.uint8Array({ minLength: 10, maxLength: 10 }),
        fc.uint8Array({ minLength: 10, maxLength: 10 }),
        (t, dt, r1, r2) => {
          const t2 = Math.min(MAX_TIME, t + dt);
          fc.pre(t2 > t);
          expect(ulid(t, r1) < ulid(t2, r2)).toBe(true);
        },
      ),
    );
  });

  it('is deterministic for the same inputs', () => {
    const r = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(ulid(123456789, r)).toBe(ulid(123456789, r));
  });

  it.each([
    ['negative time', -1],
    ['fractional time', 1.5],
    ['NaN time', Number.NaN],
    ['Infinity time', Number.POSITIVE_INFINITY],
    ['time of 2^48', 2 ** 48],
    ['unsafe time', 2 ** 53],
  ])('rejects %s', (_name, t) => {
    expect(() => ulid(t, ZEROS)).toThrow(RangeError);
  });

  it.each([
    ['9 bytes', 9],
    ['11 bytes', 11],
    ['no bytes', 0],
  ])('rejects randomness of %s', (_name, n) => {
    expect(() => ulid(0, new Uint8Array(n))).toThrow(RangeError);
  });
});

describe('isUlid', () => {
  const ok = '01ARYZ6S41TSV4RRFFQ69G5FAV';
  it('accepts a valid ULID', () => {
    expect(isUlid(ok)).toBe(true);
  });
  it.each([
    ['lowercase', ok.toLowerCase()],
    ['too short', ok.slice(1)],
    ['too long', ok + '0'],
    ['contains I', 'I' + ok.slice(1)],
    ['contains L', ok.slice(0, 5) + 'L' + ok.slice(6)],
    ['contains O', ok.slice(0, 5) + 'O' + ok.slice(6)],
    ['contains U', ok.slice(0, 5) + 'U' + ok.slice(6)],
    ['first character 8 (overflows 48 bits)', '8' + ok.slice(1)],
    ['empty', ''],
  ])('rejects %s', (_name, s) => {
    expect(isUlid(s)).toBe(false);
  });
});
