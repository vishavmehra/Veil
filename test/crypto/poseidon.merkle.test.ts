import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { poseidon3, poseidon9 } from 'poseidon-lite';
import { FIELD_PRIME, hashLeaf, hashNode, hashPackedLeaf, PACKED_LEAF_FIELDS, poseidon, sha248 } from '@veil/crypto';

// The node hash and the packed-leaf hash take their own table from their own file (B-48), so a page that only checks a log
// or an event file loads two Poseidon tables, not sixteen. These tests hold them equal to the generic hashes in ./poseidon.
describe('poseidon-merkle: the node hash and the packed-leaf hash', () => {
  const field = fc.bigInt({ min: 0n, max: FIELD_PRIME - 1n });
  const eight = fc.array(field, { minLength: PACKED_LEAF_FIELDS, maxLength: PACKED_LEAF_FIELDS });

  it('a packed leaf is eight fields, as packLeaf returns them', () => {
    expect(PACKED_LEAF_FIELDS).toBe(8);
  });

  it('hashNode is Poseidon(1, l, r), the same value as the generic poseidon gives', async () => {
    expect(hashNode(5n, 6n)).toBe(poseidon3([1, 5, 6]));
    await fc.assert(
      fc.property(field, field, (a, b) => hashNode(a, b) === poseidon([1n, a, b])),
      { numRuns: 50 },
    );
  });

  it('hashPackedLeaf is Poseidon(0, f0..f7), the same value as hashLeaf gives for eight fields', async () => {
    const fields = [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n];
    expect(hashPackedLeaf(fields)).toBe(poseidon9([0, 1, 2, 3, 4, 5, 6, 7, 8]));
    await fc.assert(
      fc.property(eight, (f) => hashPackedLeaf(f) === hashLeaf(f)),
      { numRuns: 50 },
    );
  });

  it('a packed leaf never equals a node over any two of its fields', async () => {
    await fc.assert(
      fc.property(eight, (f) => hashPackedLeaf(f) !== hashNode(f[0] ?? 0n, f[1] ?? 0n)),
      { numRuns: 50 },
    );
  });

  it('hashPackedLeaf refuses any count but eight', () => {
    for (const n of [0, 1, 7, 9, 15]) {
      expect(() => hashPackedLeaf(Array<bigint>(n).fill(1n))).toThrow(RangeError);
    }
    expect(() => hashPackedLeaf(Array<bigint>(8).fill(1n))).not.toThrow();
  });

  it('both refuse an input that is not a field element, as poseidon does', () => {
    const message = 'poseidon: input is not a field element';
    expect(() => hashNode(FIELD_PRIME, 1n)).toThrow(message);
    expect(() => hashNode(1n, -1n)).toThrow(message);
    expect(() => hashPackedLeaf([1n, 1n, 1n, 1n, 1n, 1n, 1n, FIELD_PRIME])).toThrow(message);
    expect(() => hashPackedLeaf([-1n, 1n, 1n, 1n, 1n, 1n, 1n, 1n])).toThrow(message);
  });

  it('works with a packed string field from sha248', () => {
    const f = [0n, sha248('type'), sha248('subject'), sha248('actor'), 7n, sha248('source'), 123n, sha248('salt')];
    expect(hashPackedLeaf(f)).toBe(hashLeaf(f));
  });
});

// poseidon-lite is CommonJS: whoever imports its entry file, or a module that does, keeps the constants of all sixteen
// arities (about 380 kB of gzip) in the bundle. These source checks stop a tidy-up from joining the pieces again.
describe('poseidon-merkle: what each file imports', () => {
  const read = (name: string): string => readFileSync(`packages/crypto/src/${name}`, 'utf8');

  it('takes the two arities from their own files, never the package entry', () => {
    const source = read('poseidon-merkle.ts');
    expect(source).toMatch(/from 'poseidon-lite\/poseidon3'/);
    expect(source).toMatch(/from 'poseidon-lite\/poseidon9'/);
    expect(source).not.toMatch(/from 'poseidon-lite'/);
  });

  it('keeps the field, the input check and sha248 free of every Poseidon table', () => {
    expect(read('poseidon-field.ts')).not.toMatch(/from '[^']*poseidon/);
    expect(read('hashes.ts')).not.toMatch(/from '[^']*poseidon/);
  });

  it('keeps the pages that check a log or a file off the generic hashes', () => {
    for (const file of ['static/shared/disclosure-file.ts', 'static/shared/process-proof.ts']) {
      const source = readFileSync(file, 'utf8');
      const named = /import \{([^}]*)\} from '@veil\/crypto'/.exec(source)?.[1] ?? '';
      expect(named, file).toMatch(/\bhashPackedLeaf\b/);
      expect(named, file).not.toMatch(/\b(hashLeaf|poseidon)\b/);
    }
  });
});
