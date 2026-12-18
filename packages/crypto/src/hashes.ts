// SHA-256, HMAC-SHA-256, hex and base64. No Buffer: runs in browsers, Forge functions and Node.
// `sha248` (SHA-256 cut to a field element) is here, not in ./poseidon: it uses no Poseidon table, and a module that
// imports `poseidon-lite` keeps all sixteen arities in any bundle that reads one name from it (B-48).
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export type Bytes = Uint8Array;

/** UTF-8 bytes of a string (strings are always hashed as UTF-8). */
export function utf8(s: string): Bytes {
  return utf8ToBytes(s);
}

function asBytes(data: Bytes | string): Bytes {
  return typeof data === 'string' ? utf8ToBytes(data) : data;
}

/** Lower-case hex of `bytes`. */
export function hex(bytes: Bytes): string {
  return bytesToHex(bytes);
}

/** Bytes of a hex string (either case, even length, no prefix). Throws on malformed input. */
export function unhex(s: string): Bytes {
  return hexToBytes(s);
}

/** Standard base64 with padding. */
export function toBase64(bytes: Bytes): string {
  let bin = '';
  // Chunked so a large array never exceeds the argument limit of fromCharCode.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Bytes of a canonical base64 string (standard alphabet, padded). Throws on anything else. */
export function fromBase64(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // atob tolerates whitespace and missing padding; reject them so one value has one encoding.
  if (toBase64(out) !== s) throw new TypeError('fromBase64: not canonical base64');
  return out;
}

export function sha256Bytes(data: Bytes | string): Bytes {
  return sha256(asBytes(data));
}

/** SHA-256 as lower-case hex. Strings are hashed as UTF-8. */
export function sha256Hex(data: Bytes | string): string {
  return bytesToHex(sha256(asBytes(data)));
}

/** HMAC-SHA-256 as lower-case hex. Strings are used as UTF-8. */
export function hmacSha256Hex(key: Bytes | string, msg: Bytes | string): string {
  return bytesToHex(hmac(sha256, asBytes(key), asBytes(msg)));
}

/**
 * Packs a string into a field element: SHA-256 of its UTF-8 bytes, truncated to 248 bits
 * (the first 31 bytes, read big-endian). Always below 2^248, hence below the field order.
 */
export function sha248(s: string): bigint {
  let n = 0n;
  for (const b of sha256Bytes(s).subarray(0, 31)) n = (n << 8n) | BigInt(b);
  return n;
}
