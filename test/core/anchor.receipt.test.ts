// An anchor record that travels with the service's own reply (roadmap §2.2 item 10). The record says "this digest, this time, this
// serial"; the receipt is the reply that says so, and the check reads the reply and compares. The service's signature on the
// reply is NOT checked here (the open verifier tells the reader how to check it with openssl); these tests pin what is.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hashNode, sha256Hex } from '@veil/crypto';
import {
  anchorDigest,
  checkAnchor,
  makeAnchorRecord,
  parseAnchorRecord,
  parseDateFile,
  parseSignedTranscript,
  recordFromReceipt,
  verifyDateFile,
  verifySignedTranscript,
  type AnchorRecord,
  type DateFile,
  type SignedTranscript,
} from '@veil/core';
import { bytesToHex } from '../../packages/core/src/anchor/rfc3161';
import { CIRCUIT_ID, GOOD_PROOF, leafHashOf, makeDateFile } from '../helpers/date-file';
import { timestampReply } from '../helpers/timestamp-reply';
import { PRIMS, clone, makeTranscript } from '../helpers/transcript-file';

const TIME = '2026-12-18T09:30:15.250Z';
const GEN = '20261218093015.25Z';
const SERIAL = [0x0a, 0xea, 0x95, 0xcc];

/** A receipt and the record that goes with it, for `head`, as the service would give them. */
function stampOf(head: Parameters<typeof anchorDigest>[0], over: { genTime?: string; serial?: number[] } = {}) {
  const receipt = bytesToHex(timestampReply({ digestHex: anchorDigest(head, sha256Hex), genTime: over.genTime ?? GEN, serial: over.serial ?? SERIAL }));
  const record = recordFromReceipt(head, 'freetsa.org', receipt, sha256Hex) as AnchorRecord;
  return { receipt, record };
}

describe('the record that a reply makes', () => {
  const { file } = makeDateFile();
  const head = file.proof.head;

  it('is the digest, the service, the serial number as the place to find it, and the service time', () => {
    const { record } = stampOf(head);
    expect(record).toEqual({ v: 1, service: 'freetsa.org', digest: anchorDigest(head, sha256Hex), ref: 'serial:0aea95cc', anchoredAt: TIME });
    expect(parseAnchorRecord(record)).toEqual(record);
  });

  it('is not made from a reply for another head, a refusal, a SHA-1 stamp or bytes that are not a reply', () => {
    const other = makeDateFile({ byte: 2 }).file.proof.head;
    const wrongHead = bytesToHex(timestampReply({ digestHex: anchorDigest(other, sha256Hex) }));
    const refused = bytesToHex(timestampReply({ digestHex: anchorDigest(head, sha256Hex), status: 2 }));
    const sha1 = bytesToHex(timestampReply({ digestHex: 'ab'.repeat(20), sha1: true }));
    for (const bad of [wrongHead, refused, sha1, '', 'zz', 'ab'.repeat(40)]) expect(recordFromReceipt(head, 'freetsa.org', bad, sha256Hex)).toBeUndefined();
  });
});

describe('checking a record with its receipt', () => {
  const { file } = makeDateFile();
  const head = file.proof.head;
  const { receipt, record } = stampOf(head);

  it('passes, and says a receipt was read; without one it passes as before and says nothing of a receipt', () => {
    expect(checkAnchor(record, head, sha256Hex, receipt)).toEqual({ ok: true, service: 'freetsa.org', ref: 'serial:0aea95cc', anchoredAt: TIME, receipt: true });
    expect(checkAnchor(record, head, sha256Hex)).toEqual({ ok: true, service: 'freetsa.org', ref: 'serial:0aea95cc', anchoredAt: TIME });
  });

  it('names each way the receipt and the record can disagree', () => {
    const reason = (r: string, rec: unknown = record) => {
      const c = checkAnchor(rec, head, sha256Hex, r);
      return c.ok ? 'ok' : c.reason;
    };
    const digest = anchorDigest(head, sha256Hex);
    expect(reason('')).toBe('receipt-malformed');
    expect(reason('not hex')).toBe('receipt-malformed');
    expect(reason(bytesToHex(timestampReply({ digestHex: digest, status: 2 })))).toBe('receipt-not-granted');
    expect(reason(bytesToHex(timestampReply({ digestHex: 'cd'.repeat(32) })))).toBe('receipt-digest-mismatch');
    expect(reason(bytesToHex(timestampReply({ digestHex: 'ab'.repeat(20), sha1: true })))).toBe('receipt-digest-mismatch');
    expect(reason(stampOf(head, { genTime: '20261218093016Z' }).receipt)).toBe('receipt-time-mismatch');
    expect(reason(stampOf(head, { serial: [1] }).receipt)).toBe('receipt-ref-mismatch');
  });

  it('a record for the right head with a receipt for a different one is refused, and a record for another head is refused first', () => {
    const other = makeDateFile({ byte: 2 }).file.proof.head;
    const otherStamp = stampOf(other);
    expect(checkAnchor(record, head, sha256Hex, otherStamp.receipt)).toEqual({ ok: false, reason: 'receipt-digest-mismatch' });
    expect(checkAnchor(otherStamp.record, head, sha256Hex, otherStamp.receipt)).toEqual({ ok: false, reason: 'digest-mismatch' });
  });

  it('never throws for any receipt text', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 120 }), (r) => { expect(() => checkAnchor(record, head, sha256Hex, r)).not.toThrow(); }), { numRuns: 200 });
  });

  it('a receipt a record could not have: makeAnchorRecord still refuses a malformed time', () => {
    expect(() => makeAnchorRecord(head, 'freetsa.org', 'serial:1', '2026-12-18 09:30:15', sha256Hex)).toThrow(RangeError);
  });
});

describe('a verified-date file with a receipt', () => {
  const prims = (circuit = CIRCUIT_ID) => ({
    sha256Hex,
    hashNode,
    leafHash: leafHashOf,
    headSigOk: () => true,
    orgOf: (k: string) => (k === file.signKey ? file.proof.head.org : undefined),
    circuitIds: [circuit],
    verifyProof: (_s: string[], proof: unknown) => Promise.resolve(JSON.stringify(proof) === JSON.stringify(GOOD_PROOF)),
  });
  const made = makeDateFile();
  const file = made.file;
  const { receipt, record } = stampOf(file.proof.head);
  const withReceipt: DateFile = { ...file, anchor: record, anchorReceipt: receipt };

  it('passes the anchor check and says a receipt was read', async () => {
    const v = await verifyDateFile(withReceipt, prims());
    expect(v.checks.find((c) => c.id === 'anchor')).toEqual({ id: 'anchor', of: 'date', status: 'pass' });
    expect(v.facts?.anchor).toEqual({ service: 'freetsa.org', ref: 'serial:0aea95cc', anchoredAt: TIME, receipt: true });
  });

  it('fails the anchor check, with the reason, when the receipt says another time', async () => {
    const lie = { ...withReceipt, anchorReceipt: stampOf(file.proof.head, { genTime: '20250101000000Z' }).receipt };
    const v = await verifyDateFile(lie, prims());
    expect(v.checks.find((c) => c.id === 'anchor')).toMatchObject({ status: 'fail', reason: 'receipt-time-mismatch' });
    expect(v.ok).toBe(false);
    expect(v.facts).toBeUndefined();
  });

  it('is read from a file only as hex with a record beside it', () => {
    expect(parseDateFile(JSON.parse(JSON.stringify(withReceipt)))).toEqual(withReceipt);
    expect(parseDateFile({ ...file, anchorReceipt: receipt })).toBeUndefined(); // a receipt with no record
    for (const bad of [42, '', 'ZZ', 'abc', receipt.toUpperCase(), 'ab'.repeat(17_000)]) expect(parseDateFile({ ...withReceipt, anchorReceipt: bad }), String(bad).slice(0, 12)).toBeUndefined();
    expect(parseDateFile({ ...withReceipt, anchorReceipt: null })).toBeUndefined();
  });
});

describe('a closed transcript with a receipt', () => {
  const made = makeTranscript();
  const head = (made.doc.closed as NonNullable<SignedTranscript['closed']>).head;
  const { receipt, record } = stampOf(head);
  const anchored = (): SignedTranscript => {
    const d = clone(made.doc);
    (d.closed as NonNullable<SignedTranscript['closed']>).anchor = record;
    (d.closed as NonNullable<SignedTranscript['closed']>).anchorReceipt = receipt;
    return d;
  };
  const status = (d: SignedTranscript) => verifySignedTranscript(d, PRIMS).checks.find((c) => c.id === 'closed-anchor');

  it('is skipped when the file has no anchor, and absent when the file is not closed', () => {
    expect(status(made.doc)).toEqual({ id: 'closed-anchor', status: 'skipped' });
    expect(status(makeTranscript({ closed: false }).doc)).toBeUndefined();
  });

  it('passes with the record and its receipt, and the facts say so', () => {
    const v = verifySignedTranscript(anchored(), PRIMS);
    expect(status(anchored())).toEqual({ id: 'closed-anchor', status: 'pass' });
    expect(v.ok).toBe(true);
    expect(v.facts?.anchor).toEqual({ service: 'freetsa.org', ref: 'serial:0aea95cc', anchoredAt: TIME, receipt: true });
  });

  it('passes with a record alone, and says no receipt was read', () => {
    const d = anchored();
    delete (d.closed as { anchorReceipt?: string }).anchorReceipt;
    expect(verifySignedTranscript(d, PRIMS).facts?.anchor).toEqual({ service: 'freetsa.org', ref: 'serial:0aea95cc', anchoredAt: TIME });
  });

  it('fails when the record is for another head or the receipt disagrees, and that fails the file', () => {
    const other = makeTranscript({ size: 7, closeAt: 4 }).doc.closed as NonNullable<SignedTranscript['closed']>;
    const d1 = anchored();
    (d1.closed as NonNullable<SignedTranscript['closed']>).anchor = stampOf(other.head).record;
    expect(status(d1)).toMatchObject({ status: 'fail', reason: 'digest-mismatch' });
    const d2 = anchored();
    (d2.closed as NonNullable<SignedTranscript['closed']>).anchorReceipt = stampOf(head, { genTime: '20200101000000Z' }).receipt;
    expect(status(d2)).toMatchObject({ status: 'fail', reason: 'receipt-time-mismatch' });
    expect(verifySignedTranscript(d2, PRIMS).ok).toBe(false);
  });

  it('is read from a file, and a malformed record or a receipt without a record is not a file', () => {
    expect(parseSignedTranscript(clone(anchored()))).toEqual(anchored());
    const noRecord = anchored();
    delete (noRecord.closed as { anchor?: AnchorRecord }).anchor;
    expect(parseSignedTranscript(clone(noRecord))).toBeUndefined();
    const bad = anchored();
    (bad.closed as { anchor?: unknown }).anchor = { v: 1 };
    expect(parseSignedTranscript(clone(bad))).toBeUndefined();
    const badHex = anchored();
    (badHex.closed as { anchorReceipt?: string }).anchorReceipt = 'nothex';
    expect(parseSignedTranscript(clone(badHex))).toBeUndefined();
  });

  it('the owner\'s signature does not cover the anchor: it is checked against the head, whoever added it', () => {
    const d = anchored();
    expect(verifySignedTranscript(d, PRIMS).checks.find((c) => c.id === 'signature')?.status).toBe('pass');
    expect(verifySignedTranscript(d, PRIMS).checks.find((c) => c.id === 'closed-head')?.status).toBe('pass');
  });
});
