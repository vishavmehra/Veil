import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  fromBase64,
  hex,
  hmacSha256Hex,
  randomBytes,
  randomSaltHex,
  sha256Hex,
  toBase64,
  unhex,
} from '@veil/crypto';

describe('sha256Hex', () => {
  // FIPS 180-4 / NIST CAVP example messages.
  it('matches the published vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('hashes a string as its UTF-8 bytes', () => {
    expect(sha256Hex('é')).toBe(sha256Hex(new Uint8Array([0xc3, 0xa9])));
  });
});

describe('hmacSha256Hex', () => {
  // RFC 4231 test cases 1 and 2.
  it('matches RFC 4231', () => {
    expect(hmacSha256Hex(new Uint8Array(20).fill(0x0b), 'Hi There')).toBe(
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    );
    expect(hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });

  it('depends on the key and on the message', () => {
    const base = hmacSha256Hex('k', 'm');
    expect(hmacSha256Hex('k2', 'm')).not.toBe(base);
    expect(hmacSha256Hex('k', 'm2')).not.toBe(base);
  });
});

describe('hex and base64', () => {
  it('round-trip any bytes', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (b) => {
        expect(unhex(hex(b))).toEqual(b);
        expect(fromBase64(toBase64(b))).toEqual(b);
      }),
    );
  });

  it('have the standard spellings', () => {
    expect(hex(new Uint8Array([0, 15, 255]))).toBe('000fff');
    expect(unhex('000FFF')).toEqual(new Uint8Array([0, 15, 255]));
    expect(toBase64(new TextEncoder().encode('Veil'))).toBe('VmVpbA==');
    expect(fromBase64('VmVpbA==')).toEqual(new TextEncoder().encode('Veil'));
  });

  it('base64 handles an array larger than the argument limit of fromCharCode', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 251);
    expect(fromBase64(toBase64(big))).toEqual(big);
  });

  it('reject malformed hex and non-canonical base64', () => {
    expect(() => unhex('abc')).toThrow();
    expect(() => unhex('zz')).toThrow();
    expect(() => fromBase64('VmVpbA')).toThrow(); // missing padding
    expect(() => fromBase64('Vm Vp bA==')).toThrow(); // whitespace
    expect(() => fromBase64('VmVpbB==')).toThrow(); // non-zero trailing bits
    expect(() => fromBase64('!!!!')).toThrow();
  });
});

describe('random', () => {
  it('randomBytes returns n bytes and differs between calls', () => {
    expect(randomBytes(0)).toHaveLength(0);
    expect(randomBytes(32)).toHaveLength(32);
    expect(hex(randomBytes(32))).not.toBe(hex(randomBytes(32)));
  });

  it('a salt is 128 bits as 32 hex characters, and fresh each time', () => {
    const a = randomSaltHex();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(randomSaltHex()).not.toBe(a);
  });

  it('a salt takes an injected source', () => {
    expect(randomSaltHex((n) => new Uint8Array(n).fill(0xab))).toBe('ab'.repeat(16));
  });
});
