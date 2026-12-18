// Ed25519 signatures (technical-doc §3.7) over @noble/curves.
import { ed25519 } from '@noble/curves/ed25519.js';
import { hex, sha256Bytes } from './hashes';
import { randomBytes, type Rand } from './random';

export interface SigningKey {
  /** 32-byte Ed25519 seed. Never leaves the data owner's backend. */
  readonly secretKey: Uint8Array;
  /** 32-byte public key. */
  readonly publicKey: Uint8Array;
}

/** A fresh Ed25519 key pair. `rand` is for tests; it is asked for 32 bytes. */
export function generateSigningKey(rand: Rand = randomBytes): SigningKey {
  const secretKey = ed25519.utils.randomSecretKey(rand(32));
  return { secretKey, publicKey: ed25519.getPublicKey(secretKey) };
}

export function publicKeyOf(secretKey: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(secretKey);
}

/** 64-byte signature. Throws only on a malformed secret key (a programming error). */
export function sign(msg: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return ed25519.sign(msg, secretKey);
}

/**
 * True only for a valid signature. Never throws: a malformed signature or key is just `false`.
 * Strict RFC 8032 decoding (`zip215: false`), and a small-order public key is refused outright. With noble's
 * default (ZIP-215) a small-order key accepts a signature of zeros for every message (checked: 16 of 16 forgeries
 * on the torsion subgroup), so a partner could later disown anything it signed. Strict mode alone already rejects
 * these in 2.5.0; the explicit check keeps that true if the library's strict mode changes.
 */
export function verify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean {
  try {
    if (ed25519.Point.fromBytes(publicKey, false).isSmallOrder()) return false;
    return ed25519.verify(sig, msg, publicKey, { zip215: false });
  } catch {
    return false;
  }
}

/** OrgId: hex of the first 16 bytes of SHA-256 of the signing public key (32 hex characters). */
export function orgIdOf(publicKey: Uint8Array): string {
  return hex(sha256Bytes(publicKey).subarray(0, 16));
}
