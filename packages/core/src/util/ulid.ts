// ULID (technical-doc §3.2 ids; dependencies §2.4): 48-bit time + 80 bits of randomness, Crockford base32.
// Pure: the caller supplies the time and the random bytes (P-8).

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_CHARS = 10;
const RANDOM_BYTES = 10;
const MAX_TIME_MS = 2 ** 48 - 1;

const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** True if `s` is a well-formed ULID (26 uppercase Crockford characters, time part within 48 bits). */
export function isUlid(s: string): boolean {
  return ULID_RE.test(s);
}

/**
 * Builds a ULID from a millisecond timestamp and exactly 10 random bytes.
 * Later times give lexicographically later strings. Throws `RangeError` on bad input.
 */
export function ulid(timeMs: number, random: Uint8Array): string {
  if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > MAX_TIME_MS) {
    throw new RangeError('ulid: time must be an integer in [0, 2^48)');
  }
  if (random.length !== RANDOM_BYTES) {
    throw new RangeError(`ulid: need exactly ${RANDOM_BYTES} random bytes`);
  }
  const time: string[] = new Array<string>(TIME_CHARS);
  let t = timeMs;
  for (let i = TIME_CHARS - 1; i >= 0; i--) {
    time[i] = ALPHABET.charAt(t % 32);
    t = Math.floor(t / 32);
  }
  // 80 bits is exactly 16 groups of 5, so no bits are left over at the end.
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const byte of random) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((acc >>> (bits - 5)) & 31);
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  return time.join('') + out;
}
