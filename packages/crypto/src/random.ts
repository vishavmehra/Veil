// Randomness. This package may reach for the platform CSPRNG; packages/core may not.
import { hex } from './hashes';

/** A source of random bytes. Tests pass a deterministic one; production uses `randomBytes`. */
export type Rand = (n: number) => Uint8Array;

/** `n` bytes from the platform CSPRNG (`crypto.getRandomValues`). */
export function randomBytes(n: number): Uint8Array {
  const c = globalThis.crypto;
  if (c === undefined || typeof c.getRandomValues !== 'function') {
    throw new Error('randomBytes: no crypto.getRandomValues in this runtime');
  }
  return c.getRandomValues(new Uint8Array(n));
}

/** A 128-bit random salt as 32 lower-case hex characters. */
export function randomSaltHex(rand: Rand = randomBytes): string {
  return hex(rand(16));
}
