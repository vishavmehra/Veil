import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fromBase64,
  generateSealKey,
  generateSigningKey,
  hashLeaf,
  hashNode,
  hex,
  hmacSha256Hex,
  open,
  orgIdOf,
  poseidonChain,
  randomBytes,
  randomSaltHex,
  seal,
  sha248,
  sha256Hex,
  sign,
  toBase64,
  unhex,
  utf8,
  verify,
} from '@veil/crypto';

// U-06, Node half: every primitive runs once in a plain runtime. The browser half (Custom UI frame, Forge
// function) re-runs `runAllPrimitives` there. It must not need Buffer or any Node-only global.
function runAllPrimitives(): Record<string, unknown> {
  const msg = utf8('veil runtime check');
  const sig = generateSigningKey();
  const sealKey = generateSealKey();
  const sealed = seal(msg, sealKey.publicKey);
  const salt = randomSaltHex();
  return {
    random: randomBytes(16).length === 16,
    salt: /^[0-9a-f]{32}$/.test(salt),
    sha256: sha256Hex(msg).length === 64,
    hmac: hmacSha256Hex('k', msg).length === 64,
    hexRoundTrip: hex(unhex('00ff')) === '00ff',
    base64RoundTrip: hex(fromBase64(toBase64(msg))) === hex(msg),
    poseidonLeaf: hashLeaf([1n, 2n]) > 0n,
    poseidonNode: hashNode(1n, 2n) > 0n,
    poseidonChain: poseidonChain([1n, 2n, 3n]) > 0n,
    sha248: sha248('x') < 1n << 248n,
    ed25519: verify(sign(msg, sig.secretKey), msg, sig.publicKey),
    orgId: orgIdOf(sig.publicKey).length === 32,
    sealOpen: hex(open(sealed, sealKey.secretKey) ?? new Uint8Array(0)) === hex(msg),
  };
}

describe('runtime: all primitives run once (U-06, Node half)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('every primitive works', () => {
    const results = runAllPrimitives();
    for (const [name, ok] of Object.entries(results)) expect(ok, name).toBe(true);
  });

  it('nothing needs Buffer (it is absent in browsers and may be absent in Forge)', () => {
    vi.stubGlobal('Buffer', undefined);
    expect(typeof (globalThis as { Buffer?: unknown }).Buffer).toBe('undefined');
    const results = runAllPrimitives();
    for (const [name, ok] of Object.entries(results)) expect(ok, name).toBe(true);
  });

  it('uses only what browsers and Forge provide: crypto.getRandomValues, atob, btoa, TextEncoder', () => {
    expect(typeof globalThis.crypto.getRandomValues).toBe('function');
    expect(typeof atob).toBe('function');
    expect(typeof btoa).toBe('function');
    expect(typeof TextEncoder).toBe('function');
  });
});
