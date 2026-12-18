import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { poseidon16, poseidon2, poseidon3 } from 'poseidon-lite';
import { FIELD_PRIME, hashLeaf, hashNode, poseidon, poseidonChain, sha248, sha256Hex } from '@veil/crypto';

// Published vectors: iden3/circomlibjs, test/poseidon.js (the reference JS implementation of circomlib's circuit).
// Poseidon([1,2]) is also the constant quoted in circomlib's own documentation and tests.
describe('poseidon: published circomlib vectors', () => {
  const range = (n: number): bigint[] => Array.from({ length: n }, (_, i) => BigInt(i + 1));

  it('matches circomlibjs for 1, 2, 4, 16 inputs', () => {
    expect(poseidon([1n]).toString()).toBe(
      '18586133768512220936620570745912940619677854269274689475585506675881198879027',
    );
    expect(poseidon([1n, 2n]).toString()).toBe(
      '7853200120776062878684798364095072458815029376092732009249414926327459813530',
    );
    expect(poseidon([1n, 2n, 3n, 4n])).toBe(
      0x299c867db6c1fdd79dcefa40e4510b9837e60ebb1ce0663dbaa525df65250465n,
    );
    expect(poseidon(range(16)).toString()).toBe(
      '9989051620750914585850546081941653841776809718687451684622678807385399211877',
    );
    expect(poseidon([...range(9), 0n, 0n, 0n, 0n, 0n, 0n, 0n]).toString()).toBe(
      '11882816200654282475720830292386643970958445617880627439994635298904836126497',
    );
  });

  it('rejects 0 and 17 inputs', () => {
    expect(() => poseidon([])).toThrow(RangeError);
    expect(() => poseidon(range(17))).toThrow(RangeError);
  });

  it('rejects values that are not field elements (x and x + p must not collide)', () => {
    expect(() => poseidon([-1n])).toThrow(RangeError);
    expect(() => poseidon([FIELD_PRIME])).toThrow(RangeError);
    expect(() => poseidon([FIELD_PRIME + 5n, 1n])).toThrow(RangeError);
    expect(poseidon([FIELD_PRIME - 1n])).toBeTypeOf('bigint');
  });
});

describe('poseidon: Merkle domain separation (technical-doc 5.7)', () => {
  it('hashLeaf is Poseidon(0, fields...) and hashNode is Poseidon(1, l, r)', () => {
    expect(hashLeaf([5n, 6n])).toBe(poseidon3([0, 5, 6]));
    expect(hashNode(5n, 6n)).toBe(poseidon3([1, 5, 6]));
    expect(hashLeaf([5n])).toBe(poseidon2([0, 5]));
  });

  const field = fc.bigInt({ min: 0n, max: FIELD_PRIME - 1n });

  it('a leaf over (a, b) never equals the node over (a, b)', async () => {
    await fc.assert(
      fc.property(field, field, (a, b) => hashLeaf([a, b]) !== hashNode(a, b)),
      { numRuns: 50 },
    );
  });

  it('a node can not be passed off as a leaf: Poseidon(1, a, b) differs from every leaf of the same inputs', async () => {
    await fc.assert(
      fc.property(
        field,
        field,
        (a, b) => hashNode(a, b) !== hashLeaf([1n, a, b]) && hashNode(a, b) !== hashLeaf([a, b]),
      ),
      { numRuns: 50 },
    );
  });

  it('hashLeaf takes at most 15 fields', () => {
    expect(() => hashLeaf(Array<bigint>(15).fill(1n))).not.toThrow();
    expect(() => hashLeaf(Array<bigint>(16).fill(1n))).toThrow(RangeError);
    expect(() => hashLeaf([])).not.toThrow(); // Poseidon(0): a valid, if useless, leaf
  });
});

// `commit` in spikes/u02-proof/input.mjs, copied verbatim (as TypeScript). Those proofs verified against the
// circom circuit, so agreeing with it means agreeing with schedule.circom's PoseidonChain.
function spikeCommit(salt: bigint, values: bigint[]): bigint {
  let h = salt;
  for (let k = 0; k * 15 < values.length; k++) {
    const block = values.slice(15 * k, 15 * k + 15);
    while (block.length < 15) block.push(0n);
    h = poseidon16([h, ...block]);
  }
  return h;
}

describe('poseidonChain: the commitment chain of the schedule circuit', () => {
  it('equals the spike commit() for every block boundary', () => {
    for (const n of [1, 2, 14, 15, 16, 29, 30, 31, 45, 46, 128, 512]) {
      const values = Array.from({ length: n }, (_, i) => BigInt(i * 7 + 3));
      expect(poseidonChain([99n, ...values])).toBe(spikeCommit(99n, values));
    }
  });

  // Frozen from the spike's commit() for a 16/32 and a 64/128 schedule (makeInput(t, e, 1)): the JS value equalled
  // the circuit's public input `commitment` and the Groth16 proofs verified (spikes/u02-proof/RESULTS.md).
  it('matches golden vectors produced by the spike', () => {
    const upTo = (n: number): bigint[] => Array.from({ length: n }, (_, i) => BigInt(i + 1));
    expect(poseidonChain([123456789n, ...upTo(40)]).toString()).toBe(
      '756973107425421443245022359128515928772103617762208145055717661424265152591',
    );
    expect(poseidonChain([7n, 5n]).toString()).toBe(
      '17518699637599727205216303098081569469040744774253724189225940800934983407924',
    );
    expect(poseidonChain([7n, ...upTo(15)]).toString()).toBe(
      '18462469170536597358550853743284885627885508348069259209141784830242575531400',
    );
    expect(poseidonChain([7n, ...upTo(16)]).toString()).toBe(
      '8624366441713826551026201471398482362510064375200694250877753356902100178931',
    );
  });

  it('is the first block: Poseidon of 16 values when there are at most 15 values after the salt', () => {
    const v = Array.from({ length: 15 }, (_, i) => BigInt(i + 1));
    expect(poseidonChain([4n, ...v])).toBe(poseidon([4n, ...v]));
  });

  it('depends on the salt, on every value, and on the order', () => {
    const base = poseidonChain([1n, 2n, 3n, 4n]);
    expect(poseidonChain([9n, 2n, 3n, 4n])).not.toBe(base);
    expect(poseidonChain([1n, 2n, 3n, 5n])).not.toBe(base);
    expect(poseidonChain([1n, 3n, 2n, 4n])).not.toBe(base);
  });

  it('needs a salt and at least one value', () => {
    expect(() => poseidonChain([])).toThrow(RangeError);
    expect(() => poseidonChain([1n])).toThrow(RangeError);
  });

  it('rejects a salt, a value or a running hash that is not a field element, as poseidon does', () => {
    expect(() => poseidonChain([FIELD_PRIME, 1n])).toThrow('poseidon: input is not a field element');
    expect(() => poseidonChain([1n, -1n])).toThrow('poseidon: input is not a field element');
    expect(() => poseidonChain([1n, ...Array.from({ length: 15 }, () => 1n), FIELD_PRIME + 2n])).toThrow(RangeError);
  });

  // The browser builds a commitment in a chunk of its own (static/shared/poseidon-lazy.ts). poseidon-lite is CommonJS, so
  // its entry file brings the constants of all sixteen arities (431 kB gzip); the chain takes the one it needs from its own file.
  it('loads the 16-input hash from its own file, never the package entry', () => {
    const source = readFileSync('packages/crypto/src/poseidon-chain.ts', 'utf8');
    expect(source).toMatch(/from 'poseidon-lite\/poseidon16'/);
    expect(source).not.toMatch(/from 'poseidon-lite'/);
  });
});

describe('sha248', () => {
  it('is the first 31 bytes of SHA-256, big-endian, and always below 2^248', () => {
    for (const s of ['', 'abc', 'milestone:VEIL-42', 'café \u{1F600}']) {
      const n = sha248(s);
      expect(n).toBe(BigInt('0x' + sha256Hex(s).slice(0, 62)));
      expect(n).toBeLessThan(1n << 248n);
      expect(n).toBeLessThan(FIELD_PRIME);
    }
  });

  it('is deterministic and separates inputs; the empty string has a known value', () => {
    expect(sha248('abc')).toBe(sha248('abc'));
    expect(sha248('abc')).not.toBe(sha248('abd'));
    // SHA-256("") = e3b0c442 98fc1c14 9afbf4c8 996fb924 27ae41e4 649b934c a495991b 7852b855
    expect(sha248('')).toBe(0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b8n);
  });

  it('hashes strings as UTF-8, not UTF-16', () => {
    expect(sha248('é')).toBe(BigInt('0x' + sha256Hex(new Uint8Array([0xc3, 0xa9])).slice(0, 62)));
  });
});
