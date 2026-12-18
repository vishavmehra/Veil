// Envelope sealing (technical-doc §5.12): ephemeral X25519 + HKDF-SHA256 + ChaCha20-Poly1305.
// The construction of HPKE base mode, kept behind this wrapper so a library swap changes one file [VERIFY U-06].
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8 } from './hashes';
import { randomBytes, type Rand } from './random';

const KEY_LEN = 32;
const NONCE_LEN = 12;
const TAG_LEN = 16;
/** Bytes `seal` adds to the plaintext: ephemeral public key + nonce + Poly1305 tag. */
export const SEAL_OVERHEAD = KEY_LEN + NONCE_LEN + TAG_LEN;

const INFO = utf8('veil/seal/v1');

export interface SealKey {
  /** 32-byte X25519 secret key. */
  readonly secretKey: Uint8Array;
  /** 32-byte X25519 public key; this is `Partner.sealKey`. */
  readonly publicKey: Uint8Array;
}

export function generateSealKey(rand: Rand = randomBytes): SealKey {
  const secretKey = rand(KEY_LEN);
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function deriveKey(shared: Uint8Array, ephemeralPub: Uint8Array, recipientPub: Uint8Array): Uint8Array {
  return hkdf(sha256, shared, concat(ephemeralPub, recipientPub), INFO, KEY_LEN);
}

/**
 * Seals `plaintext` to `recipientPub`. Output: ephemeralPub || nonce || ciphertext-with-tag.
 * Throws on an invalid recipient key (a pairing-time error, not a runtime one).
 */
export function seal(plaintext: Uint8Array, recipientPub: Uint8Array, rand: Rand = randomBytes): Uint8Array {
  const ephemeralSecret = rand(KEY_LEN);
  const ephemeralPub = x25519.getPublicKey(ephemeralSecret);
  const key = deriveKey(x25519.getSharedSecret(ephemeralSecret, recipientPub), ephemeralPub, recipientPub);
  const nonce = rand(NONCE_LEN);
  return concat(ephemeralPub, nonce, chacha20poly1305(key, nonce).encrypt(plaintext));
}

/** The plaintext, or null on any failure (short input, wrong key, tampering). Never throws. */
export function open(sealed: Uint8Array, recipientSecret: Uint8Array): Uint8Array | null {
  try {
    if (sealed.length < SEAL_OVERHEAD) return null;
    const ephemeralPub = sealed.subarray(0, KEY_LEN);
    const nonce = sealed.subarray(KEY_LEN, KEY_LEN + NONCE_LEN);
    const ciphertext = sealed.subarray(KEY_LEN + NONCE_LEN);
    const recipientPub = x25519.getPublicKey(recipientSecret);
    const key = deriveKey(x25519.getSharedSecret(recipientSecret, ephemeralPub), ephemeralPub, recipientPub);
    return chacha20poly1305(key, nonce).decrypt(ciphertext);
  } catch {
    return null;
  }
}
