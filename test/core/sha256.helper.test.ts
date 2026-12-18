import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../helpers/sha256';

// The chain tests rely on this helper being a correct SHA-256, so it is checked against known vectors and WebCrypto.

const webCrypto = async (s: string): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

describe('test helper sha256Hex', () => {
  it('matches the FIPS 180-4 vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('matches WebCrypto for lengths around the padding boundaries and for unicode', async () => {
    const inputs = [...Array.from({ length: 130 }, (_, i) => 'x'.repeat(i)), 'é😀€', 'a'.repeat(1000)];
    for (const s of inputs) expect(sha256Hex(s)).toBe(await webCrypto(s));
  });
});
