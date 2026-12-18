import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { ED25519_TORSION_SUBGROUP } from '@noble/curves/ed25519.js';
import { generateSigningKey, hex, orgIdOf, publicKeyOf, sha256Hex, sign, unhex, verify } from '@veil/crypto';

describe('ed25519: RFC 8032 section 7.1 vectors', () => {
  const cases = [
    {
      secret: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
      pub: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      msg: '',
      sig: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    },
    {
      secret: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
      pub: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
      msg: '72',
      sig: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    },
  ];

  for (const [i, c] of cases.entries()) {
    it(`test ${i + 1}: public key, signature and verification`, () => {
      expect(hex(publicKeyOf(unhex(c.secret)))).toBe(c.pub);
      expect(hex(sign(unhex(c.msg), unhex(c.secret)))).toBe(c.sig);
      expect(verify(unhex(c.sig), unhex(c.msg), unhex(c.pub))).toBe(true);
    });
  }
});

describe('sign and verify', () => {
  const msg = new TextEncoder().encode('envelope canonical json');

  it('round-trips for random keys and messages', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (m) => {
        const k = generateSigningKey();
        expect(verify(sign(m, k.secretKey), m, k.publicKey)).toBe(true);
      }),
      { numRuns: 25 },
    );
  });

  it('generateSigningKey is deterministic for a fixed source and random by default', () => {
    const fixed = (n: number): Uint8Array => new Uint8Array(n).fill(7);
    expect(hex(generateSigningKey(fixed).publicKey)).toBe(hex(generateSigningKey(fixed).publicKey));
    expect(hex(generateSigningKey().publicKey)).not.toBe(hex(generateSigningKey().publicKey));
    const k = generateSigningKey();
    expect(k.secretKey).toHaveLength(32);
    expect(k.publicKey).toHaveLength(32);
    expect(hex(publicKeyOf(k.secretKey))).toBe(hex(k.publicKey));
  });

  it('refuses a tampered message', () => {
    const k = generateSigningKey();
    const sig = sign(msg, k.secretKey);
    for (let i = 0; i < msg.length; i++) {
      const bad = msg.slice();
      bad[i] = (bad[i] ?? 0) ^ 1;
      expect(verify(sig, bad, k.publicKey)).toBe(false);
    }
    expect(verify(sig, msg.subarray(0, msg.length - 1), k.publicKey)).toBe(false);
  });

  it('refuses a tampered signature, bit by bit', () => {
    const k = generateSigningKey();
    const sig = sign(msg, k.secretKey);
    for (let i = 0; i < sig.length; i++) {
      const bad = sig.slice();
      bad[i] = (bad[i] ?? 0) ^ 0x80;
      expect(verify(bad, msg, k.publicKey)).toBe(false);
    }
  });

  it('refuses a different key', () => {
    const a = generateSigningKey();
    const b = generateSigningKey();
    expect(verify(sign(msg, a.secretKey), msg, b.publicKey)).toBe(false);
  });

  it('never throws on malformed input: it answers false', () => {
    const k = generateSigningKey();
    const sig = sign(msg, k.secretKey);
    expect(verify(new Uint8Array(0), msg, k.publicKey)).toBe(false);
    expect(verify(sig.subarray(0, 63), msg, k.publicKey)).toBe(false);
    expect(verify(new Uint8Array(65), msg, k.publicKey)).toBe(false);
    expect(verify(sig, msg, new Uint8Array(0))).toBe(false);
    expect(verify(sig, msg, new Uint8Array(31))).toBe(false);
    expect(verify(sig, msg, new Uint8Array(32).fill(0xff))).toBe(false); // not a curve point
    expect(verify('x' as unknown as Uint8Array, msg, k.publicKey)).toBe(false);
    expect(verify(sig, undefined as unknown as Uint8Array, k.publicKey)).toBe(false);
  });
});

describe('verify refuses small-order public keys', () => {
  // A small-order key (including the identity) can be made to "verify" for every message with a signature of
  // zeros; a partner holding one could later disown anything it signed. All eight torsion points are refused.
  it('every point of the torsion subgroup, with the zero signature and with R = A, S = 0', () => {
    const msg = new TextEncoder().encode('any message');
    expect(ED25519_TORSION_SUBGROUP).toHaveLength(8);
    for (const t of ED25519_TORSION_SUBGROUP) {
      const pub = unhex(t);
      expect(verify(new Uint8Array(64), msg, pub), t).toBe(false);
      expect(verify(new Uint8Array([...pub, ...new Uint8Array(32)]), msg, pub), t).toBe(false);
    }
  });
});

describe('orgIdOf (technical-doc 3.7)', () => {
  it('is 32 hex characters: the first 16 bytes of SHA-256 of the public key', () => {
    const k = generateSigningKey();
    const id = orgIdOf(k.publicKey);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(id).toBe(sha256Hex(k.publicKey).slice(0, 32));
  });

  it('matches a known key (RFC 8032 test 1)', () => {
    const pub = unhex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    expect(orgIdOf(pub)).toBe(sha256Hex(pub).slice(0, 32));
  });

  it('differs for different keys', () => {
    expect(orgIdOf(generateSigningKey().publicKey)).not.toBe(orgIdOf(generateSigningKey().publicKey));
  });
});
