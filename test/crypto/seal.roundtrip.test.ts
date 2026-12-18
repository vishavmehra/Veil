import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
  generateSealKey,
  hex,
  open,
  SEAL_OVERHEAD,
  seal,
  toBase64,
  unhex,
  utf8,
  type Rand,
} from '@veil/crypto';

const text = (s: string): Uint8Array => utf8(s);
/** Deterministic source: byte i of the whole stream is (i mod 251). For golden vectors only. */
function counterRand(): Rand {
  let c = 0;
  return (n) => Uint8Array.from({ length: n }, () => c++ % 251);
}

describe('x25519: RFC 7748 section 6.1', () => {
  it('derives the published public keys from the published secret keys', () => {
    const alice = generateSealKey(() =>
      unhex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a'),
    );
    const bob = generateSealKey(() =>
      unhex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb'),
    );
    expect(hex(alice.publicKey)).toBe('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
    expect(hex(bob.publicKey)).toBe('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
  });
});

describe('seal and open', () => {
  it('round-trip arbitrary plaintexts, including empty', async () => {
    const k = generateSealKey();
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 400 }), (m) => {
        const sealed = seal(m, k.publicKey);
        expect(sealed).toHaveLength(m.length + SEAL_OVERHEAD);
        expect(open(sealed, k.secretKey)).toEqual(m);
      }),
      { numRuns: 25 },
    );
  });

  it('layout is ephemeralPub (32) || nonce (12) || ciphertext || tag (16)', () => {
    const k = generateSealKey();
    const sealed = seal(text('hello'), k.publicKey);
    expect(SEAL_OVERHEAD).toBe(60);
    expect(sealed).toHaveLength(5 + 60);
  });

  it('two seals of the same message differ (fresh ephemeral key and nonce)', () => {
    const k = generateSealKey();
    const m = text('same message');
    const a = seal(m, k.publicKey);
    const b = seal(m, k.publicKey);
    expect(hex(a)).not.toBe(hex(b));
    expect(hex(a.subarray(0, 32))).not.toBe(hex(b.subarray(0, 32)));
    expect(open(a, k.secretKey)).toEqual(m);
    expect(open(b, k.secretKey)).toEqual(m);
  });

  it('a wrong key gets null', () => {
    const k = generateSealKey();
    const other = generateSealKey();
    expect(open(seal(text('secret'), k.publicKey), other.secretKey)).toBeNull();
  });

  it('a flipped bit anywhere gets null: ephemeral key, nonce, ciphertext and tag', () => {
    const k = generateSealKey();
    const sealed = seal(text('a message of some length'), k.publicKey);
    for (let i = 0; i < sealed.length; i++) {
      const bad = sealed.slice();
      bad[i] = (bad[i] ?? 0) ^ 1;
      expect(open(bad, k.secretKey), `byte ${i}`).toBeNull();
    }
  });

  it('truncated, extended and empty input get null', () => {
    const k = generateSealKey();
    const sealed = seal(text('truncate me'), k.publicKey);
    expect(open(new Uint8Array(0), k.secretKey)).toBeNull();
    for (const len of [1, 31, 32, 43, 44, 59, sealed.length - 1]) {
      expect(open(sealed.subarray(0, len), k.secretKey), `length ${len}`).toBeNull();
    }
    expect(open(new Uint8Array([...sealed, 0]), k.secretKey)).toBeNull();
  });

  it('input that is only a header gets null (no ciphertext, no valid tag)', () => {
    const k = generateSealKey();
    expect(open(new Uint8Array(SEAL_OVERHEAD), k.secretKey)).toBeNull();
    expect(open(new Uint8Array(SEAL_OVERHEAD).fill(0xff), k.secretKey)).toBeNull();
  });

  it('a malformed secret key gets null, not a throw', () => {
    const k = generateSealKey();
    const sealed = seal(text('x'), k.publicKey);
    expect(open(sealed, new Uint8Array(0))).toBeNull();
    expect(open(sealed, new Uint8Array(31))).toBeNull();
  });

  it('sealing to a low-order or malformed recipient key throws (a pairing-time error)', () => {
    expect(() => seal(text('x'), new Uint8Array(32))).toThrow();
    expect(() => seal(text('x'), new Uint8Array(5))).toThrow();
  });

  it('is bound to the recipient: a message sealed to A does not open for B even with the same ephemeral key', () => {
    const a = generateSealKey();
    const b = generateSealKey();
    const m = text('for A only');
    const sealed = seal(m, a.publicKey, counterRand());
    expect(open(sealed, a.secretKey)).toEqual(m);
    expect(open(sealed, b.secretKey)).toBeNull();
  });
});

// Independent check of the construction (technical-doc 5.12) with WebCrypto: X25519 and HKDF-SHA256 from the
// runtime, not from noble. Only the AEAD step uses the library.
describe('seal construction matches the spec, checked with WebCrypto', () => {
  const b64url = (b: Uint8Array): string =>
    toBase64(b).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

  async function openWithWebCrypto(
    sealed: Uint8Array,
    secret: Uint8Array,
    pub: Uint8Array,
  ): Promise<Uint8Array> {
    const subtle = globalThis.crypto.subtle;
    const eph = sealed.subarray(0, 32);
    const nonce = sealed.subarray(32, 44);
    const privKey = await subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'X25519', d: b64url(secret), x: b64url(pub) },
      { name: 'X25519' },
      false,
      ['deriveBits'],
    );
    const ephKey = await subtle.importKey('raw', new Uint8Array(eph), { name: 'X25519' }, false, []);
    const shared = await subtle.deriveBits({ name: 'X25519', public: ephKey }, privKey, 256);
    const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
    const salt = new Uint8Array([...eph, ...pub]);
    const info = new Uint8Array(utf8('veil/seal/v1'));
    const key = new Uint8Array(
      await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, hkdfKey, 256),
    );
    return chacha20poly1305(key, nonce).decrypt(sealed.subarray(44));
  }

  it('salt = ephemeralPub || recipientPub, info = "veil/seal/v1", 32-byte key', async () => {
    const k = generateSealKey();
    const m = text('interop');
    const sealed = seal(m, k.publicKey);
    expect(await openWithWebCrypto(sealed, k.secretKey, k.publicKey)).toEqual(m);
  });
});

// Regression vector made by this implementation (not external): it pins the byte layout, the HKDF salt order and
// the info string, so an accidental change of the construction fails here. Changing it is a new format version.
describe('seal golden vector', () => {
  it('is stable for a fixed random source', () => {
    const recipient = generateSealKey(() =>
      unhex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb'),
    );
    const sealed = seal(text('veil'), recipient.publicKey, counterRand());
    expect(hex(sealed)).toBe(GOLDEN_SEALED);
    expect(open(sealed, recipient.secretKey)).toEqual(text('veil'));
  });
});

const GOLDEN_SEALED =
  '8f40c5adb68f25624ae5b214ea767a6ec94d829d3d7b5e1ad1ba6f3e2138285f202122232425262728292a2b0c2ebd5168638e6f46106c739a7c66894574e87b';
