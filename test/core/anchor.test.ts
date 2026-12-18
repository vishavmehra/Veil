// P1 public anchoring (roadmap §2.2 item 10), the part that needs no network: the record that says "this head was
// timestamped here, then", and the check that the record is about that head. Reaching a service is not built (egress
// needs the owner); the record is what a later adapter fills in. D-14: an anchor proves a head existed by a time. It
// says nothing about what other partners were shown, so nothing here compares heads of different partners.
import { describe, expect, it } from 'vitest';
import {
  ANCHOR_TEXT_MAX,
  anchorDigest,
  anchorText,
  checkAnchor,
  makeAnchorRecord,
  parseAnchorRecord,
  type AnchorRecord,
} from '../../packages/core/src/anchor/anchor';
import { HEAD_SIGNED_FIELDS, headSigningFields } from '../../packages/core/src/log/head';
import type { Head } from '../../packages/core/src/types/log';
import { sha256Hex } from '../helpers/sha256';

const head: Head = {
  org: '0123456789abcdef0123456789abcdef',
  size: 41,
  root: '12345678901234567890',
  at: '2026-12-17T10:00:00.000Z',
  sig: 'aa'.repeat(64),
};
const rec = makeAnchorRecord(head, 'ots', 'tx:abc123', '2026-12-17T10:04:11.250Z', sha256Hex);

describe('the anchor digest', () => {
  it('is SHA-256 of the head fields that are signed, in canonical form, and nothing else', () => {
    expect(anchorText(head)).toBe('{"at":"2026-12-17T10:00:00.000Z","org":"0123456789abcdef0123456789abcdef","root":"12345678901234567890","size":41}');
    expect(anchorDigest(head, sha256Hex)).toBe(sha256Hex(anchorText(head)));
    expect(Object.keys(headSigningFields(head))).toEqual([...HEAD_SIGNED_FIELDS]);
  });

  it('does not depend on the signature, and changes with any signed field', () => {
    const d = anchorDigest(head, sha256Hex);
    expect(anchorDigest({ ...head, sig: 'bb'.repeat(64) }, sha256Hex)).toBe(d);
    for (const other of [{ size: 42 }, { root: '12345678901234567891' }, { at: '2026-12-17T10:00:00.001Z' }, { org: 'f'.repeat(32) }]) {
      expect(anchorDigest({ ...head, ...other }, sha256Hex)).not.toBe(d);
    }
  });
});

describe('an anchor record', () => {
  it('carries the digest, the service, where to find the receipt and the service time, and no head content', () => {
    expect(rec).toEqual({
      v: 1,
      service: 'ots',
      digest: anchorDigest(head, sha256Hex),
      ref: 'tx:abc123',
      anchoredAt: '2026-12-17T10:04:11.250Z',
    });
    // A head reveals a log size and a root. The record holds neither: only their hash.
    expect(JSON.stringify(rec)).not.toContain(head.root);
    expect(JSON.stringify(rec)).not.toContain(head.org);
  });

  it('survives a trip through JSON text', () => {
    expect(parseAnchorRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
  });

  it('is refused when it is not exactly this shape', () => {
    const bad: unknown[] = [
      undefined,
      null,
      'text',
      [],
      { ...rec, v: 2 },
      { ...rec, v: undefined },
      { ...rec, digest: rec.digest.toUpperCase() },
      { ...rec, digest: rec.digest.slice(1) },
      { ...rec, service: '' },
      { ...rec, service: 'x'.repeat(ANCHOR_TEXT_MAX + 1) },
      { ...rec, service: 7 },
      { ...rec, ref: '' },
      { ...rec, ref: 'x'.repeat(ANCHOR_TEXT_MAX + 1) },
      { ...rec, anchoredAt: '2026-12-17' },
      { ...rec, anchoredAt: '2026-12-17T10:04:11Z' }, // seconds only: one spelling per time
      { ...rec, anchoredAt: 1_765_000_000_000 },
      { ...rec, extra: 'field' },
    ];
    for (const b of bad) expect(parseAnchorRecord(b), JSON.stringify(b)).toBeUndefined();
  });

  it('is refused when a building input is malformed, so a bad record is never written', () => {
    expect(() => makeAnchorRecord(head, '', 'r', '2026-12-17T10:04:11.250Z', sha256Hex)).toThrow(RangeError);
    expect(() => makeAnchorRecord(head, 'ots', 'r', 'yesterday', sha256Hex)).toThrow(RangeError);
  });
});

describe('checking a record against a head', () => {
  it('accepts the head it was made for and reports the service time, not the site time', () => {
    expect(checkAnchor(rec, head, sha256Hex)).toEqual({
      ok: true,
      service: 'ots',
      ref: 'tx:abc123',
      anchoredAt: '2026-12-17T10:04:11.250Z',
    });
  });

  it('accepts the same head with a different signature (the record is about the content that was signed)', () => {
    expect(checkAnchor(rec, { ...head, sig: 'cc'.repeat(64) }, sha256Hex).ok).toBe(true);
  });

  it('refuses a record for another head: a later one, a rewritten root, another log', () => {
    for (const other of [{ size: 42 }, { root: '999' }, { org: 'e'.repeat(32) }, { at: '2026-12-17T11:00:00.000Z' }]) {
      expect(checkAnchor(rec, { ...head, ...other }, sha256Hex)).toEqual({ ok: false, reason: 'digest-mismatch' });
    }
  });

  it('refuses a record that is not a record, and never throws', () => {
    for (const bad of [undefined, null, 42, 'x', {}, { ...rec, digest: 'zz' }] as unknown[]) {
      expect(checkAnchor(bad, head, sha256Hex)).toEqual({ ok: false, reason: 'malformed' });
    }
    const odd = { ...head, size: Number.NaN };
    expect(checkAnchor(rec, odd, sha256Hex)).toEqual({ ok: false, reason: 'digest-mismatch' });
  });

  it('is a plain record: the type needs no head, so it can be stored and sent on its own', () => {
    const stored: AnchorRecord = JSON.parse(JSON.stringify(rec)) as AnchorRecord;
    expect(checkAnchor(stored, head, sha256Hex).ok).toBe(true);
  });
});
