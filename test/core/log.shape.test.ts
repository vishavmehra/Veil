// Shape checks for a leaf, an inclusion proof, a head and a disclosure file that came from outside (an envelope from
// another company, or a file an auditor was handed). Nothing is trusted until every field is checked (technical-doc §4.3).
import { describe, expect, it } from 'vitest';
import {
  LEAF_TYPES,
  asHead,
  asInclusion,
  asLeaf,
  eventOf,
  parseDisclosureFile,
  type Head,
  type InclusionProof,
  type Leaf,
} from '@veil/core';

const leaf: Leaf = {
  seq: 7,
  type: 'issue.transitioned',
  subject: 'AUD-107',
  actorHash: '12345',
  sourceAt: 1_765_000_000_000,
  sourceId: 'chg-9',
  digest: '987654321',
  salt: 'ab'.repeat(16),
};
const inclusion: InclusionProof = { seq: 7, size: 9, path: ['1', '22', '333'] };
const head: Head = { org: 'a'.repeat(32), size: 9, root: '424242', at: '2026-12-17T09:00:00.000Z', sig: 'b'.repeat(128) };
const file = { v: 1, signKey: 'c'.repeat(64), head, leaf, inclusion };

describe('asLeaf', () => {
  it('accepts a well-formed leaf and returns exactly its eight fields', () => {
    expect(asLeaf({ ...leaf, extra: 'ignored' })).toEqual(leaf);
  });

  it('knows exactly the eight leaf types', () => {
    expect([...LEAF_TYPES].sort()).toEqual(
      ['approval.added', 'issue.created', 'issue.estimate', 'issue.link', 'issue.transitioned', 'key.rotated', 'snapshot.schedule', 'transcript.closed'],
    );
  });

  it.each([
    ['not an object', 'x'],
    ['an array', []],
    ['null', null],
    ['an unknown type', { ...leaf, type: 'issue.deleted' }],
    ['a negative position', { ...leaf, seq: -1 }],
    ['a fractional position', { ...leaf, seq: 1.5 }],
    ['an unsafe integer time', { ...leaf, sourceAt: 2 ** 60 }],
    ['a subject over 128 characters', { ...leaf, subject: 'x'.repeat(129) }],
    ['a source id over 128 characters', { ...leaf, sourceId: 'x'.repeat(129) }],
    ['an actor hash that is not text', { ...leaf, actorHash: 5 }],
    ['a digest that is not a canonical decimal', { ...leaf, digest: '0123' }],
    ['a digest in hex', { ...leaf, digest: '0xff' }],
    ['a salt over 64 characters', { ...leaf, salt: 'a'.repeat(65) }],
    ['a missing salt', { ...leaf, salt: undefined }],
  ])('refuses %s', (_name, v) => {
    expect(asLeaf(v)).toBeUndefined();
  });
});

describe('asInclusion', () => {
  it('accepts a well-formed proof and drops extra fields', () => {
    expect(asInclusion({ ...inclusion, extra: 1 })).toEqual(inclusion);
  });

  it.each([
    ['a path element that is not a canonical decimal', { ...inclusion, path: ['01'] }],
    ['a path element that is a number', { ...inclusion, path: [1] }],
    ['a path longer than 64', { ...inclusion, path: Array.from({ length: 65 }, () => '1') }],
    ['a path that is not a list', { ...inclusion, path: '1' }],
    ['a negative size', { ...inclusion, size: -1 }],
    ['no position', { size: 9, path: [] }],
  ])('refuses %s', (_name, v) => {
    expect(asInclusion(v)).toBeUndefined();
  });
});

describe('asHead', () => {
  it('accepts a well-formed head', () => {
    expect(asHead({ ...head, extra: true })).toEqual(head);
  });

  it.each([
    ['an org id that is not 32 lowercase hex', { ...head, org: 'A'.repeat(32) }],
    ['a root that is not a canonical decimal', { ...head, root: '0x10' }],
    ['a root over 80 digits', { ...head, root: '1'.repeat(81) }],
    ['a signature of the wrong length', { ...head, sig: 'b'.repeat(127) }],
    ['a time over 40 characters', { ...head, at: 'x'.repeat(41) }],
    ['a size that is not a count', { ...head, size: 1.5 }],
  ])('refuses %s', (_name, v) => {
    expect(asHead(v)).toBeUndefined();
  });
});

describe('parseDisclosureFile', () => {
  it('reads a file as JSON text or as an already parsed value', () => {
    expect(parseDisclosureFile(JSON.stringify(file))).toEqual(file);
    expect(parseDisclosureFile(file)).toEqual(file);
  });

  it.each([
    ['text that is not JSON', '{nope'],
    ['a version that is not 1', { ...file, v: 2 }],
    ['no signing key', { ...file, signKey: undefined }],
    ['a signing key that is not 64 hex characters', { ...file, signKey: 'c'.repeat(63) }],
    ['a head that fails its shape check', { ...file, head: { ...head, sig: 'zz' } }],
    ['a leaf that fails its shape check', { ...file, leaf: { ...leaf, type: 'nope' } }],
    ['an inclusion proof that fails its shape check', { ...file, inclusion: { ...inclusion, path: ['x'] } }],
    ['an array', [file]],
  ])('refuses %s', (_name, v) => {
    expect(parseDisclosureFile(v)).toBeUndefined();
  });
});

describe('eventOf', () => {
  it('keeps what a person needs to pick an event and leaves out the salt, the digest and the hashed actor', () => {
    expect(eventOf(leaf)).toEqual({
      seq: 7,
      type: 'issue.transitioned',
      subject: 'AUD-107',
      sourceAt: 1_765_000_000_000,
      sourceId: 'chg-9',
    });
    const text = JSON.stringify(eventOf(leaf));
    expect(text).not.toContain(leaf.salt);
    expect(text).not.toContain(leaf.digest);
    expect(text).not.toContain(leaf.actorHash);
  });
});
