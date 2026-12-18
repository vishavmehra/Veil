// The open verifier on a file that carries a public timestamp and the service's receipt (roadmap §2.2 item 10). The samples it
// ships have no timestamp, so these files are the shipped samples plus an anchor built here: the receipt is made by the fake
// time-stamp reply (test/helpers/timestamp-reply.ts) for the digest of the sample's own head, nothing is sent anywhere.
// What is checked: a receipt that agrees passes and is offered for saving; one that names another digest, time or serial number,
// or is not a granted reply, fails the anchor check and is not offered; the page's strings cover every check it can show.
import { describe, expect, it } from 'vitest';
import { anchorDigest, bytesToHex, recordFromReceipt, type Head } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import { VERIFIER_COPY } from '../../static/shared/copy';
import dateText from '../../verifier/examples/verified-date.json?raw';
import transcriptText from '../../verifier/examples/transcript.json?raw';
import { checkTranscriptFile, makeVerifier, type TranscriptFileReport } from '../../verifier/check';
import { timestampReply } from '../helpers/timestamp-reply';
import { browserSnarkjs } from './browser-snarkjs';

type Doc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test edits of parsed sample files
const verifier = makeVerifier(browserSnarkjs);
const SERVICE = 'freetsa.org';

/** The receipt a service would return for this head, as hex, and the record built from it the way the app builds it. */
function stamp(head: Head, over: { digestHex?: string; genTime?: string; serial?: number[]; status?: number } = {}) {
  const receipt = bytesToHex(timestampReply({ digestHex: over.digestHex ?? anchorDigest(head, sha256Hex), ...over }));
  const record = recordFromReceipt(head, SERVICE, receipt, sha256Hex);
  return { receipt, record };
}

const transcript = (edit: (d: Doc) => void = () => undefined): string => {
  const d = JSON.parse(transcriptText) as Doc;
  edit(d);
  return JSON.stringify(d);
};
const signed = (text: string): Extract<TranscriptFileReport, { kind: 'signed' }> => {
  const r = checkTranscriptFile(text);
  if (r.kind !== 'signed') throw new Error('not read as a signed transcript');
  return r;
};
const closedHead = (): Head => (JSON.parse(transcriptText) as Doc)['closed']['head'] as Head;
const anchored = (receipt?: string, record?: unknown): string =>
  transcript((d) => {
    d['closed']['anchor'] = record;
    if (receipt !== undefined) d['closed']['anchorReceipt'] = receipt;
  });
const anchorCheck = (r: ReturnType<typeof signed>) => r.verdict.checks.find((c) => c.id === 'closed-anchor');

describe('a closed transcript with a public timestamp and its receipt', () => {
  const head = closedHead();
  const { receipt, record } = stamp(head, { genTime: '20261218093015.123Z' });

  it('passes the anchor check, says what the receipt named, and offers the digest and the reply to save', () => {
    expect(record).toBeDefined();
    const r = signed(anchored(receipt, record));
    expect(r.verdict.ok).toBe(true);
    expect(anchorCheck(r)).toEqual({ id: 'closed-anchor', status: 'pass' });
    expect(r.verdict.facts?.anchor).toEqual({ service: SERVICE, ref: record?.ref, anchoredAt: '2026-12-18T09:30:15.123Z', receipt: true });
    expect(r.receipt).toEqual({ digest: anchorDigest(head, sha256Hex), receiptHex: receipt });
  });

  it('still passes with the record alone, and then offers nothing to save', () => {
    const r = signed(anchored(undefined, record));
    expect(r.verdict.ok).toBe(true);
    expect(r.verdict.facts?.anchor).toEqual({ service: SERVICE, ref: record?.ref, anchoredAt: '2026-12-18T09:30:15.123Z' });
    expect(r.receipt).toBeUndefined();
  });

  it('fails when the receipt names another digest, time or serial number, or is not a granted reply, and offers nothing', () => {
    const other = (over: Parameters<typeof stamp>[1]): string => stamp(head, over).receipt;
    const cases: [string, string][] = [
      [other({ digestHex: 'ab'.repeat(32) }), 'receipt-digest-mismatch'],
      [other({ genTime: '20261218093016Z' }), 'receipt-time-mismatch'],
      [other({ genTime: '20261218093015.123Z', serial: [0x01, 0x02] }), 'receipt-ref-mismatch'],
      [bytesToHex(timestampReply({ digestHex: 'ab'.repeat(32), status: 2 })), 'receipt-not-granted'],
      ['abcd', 'receipt-malformed'],
    ];
    for (const [bad, reason] of cases) {
      const r = signed(anchored(bad, record));
      expect(r.verdict.ok, reason).toBe(false);
      expect(anchorCheck(r), reason).toEqual({ id: 'closed-anchor', status: 'fail', reason });
      expect(r.receipt, reason).toBeUndefined();
    }
  });

  it('fails when the record is about another head, with or without a receipt', () => {
    const elsewhere = stamp({ ...head, size: head.size + 1 });
    for (const [rcpt, rec] of [[elsewhere.receipt, elsewhere.record], [undefined, elsewhere.record]] as const) {
      const r = signed(anchored(rcpt, rec));
      expect(anchorCheck(r)).toEqual({ id: 'closed-anchor', status: 'fail', reason: 'digest-mismatch' });
    }
  });

  it('does not touch the owner signature: the anchor is outside what the owner signed, so no other check changes', () => {
    const plain = signed(transcript());
    const withAnchor = signed(anchored(receipt, record));
    const rest = (r: typeof plain) => r.verdict.checks.filter((c) => c.id !== 'closed-anchor');
    expect(rest(withAnchor)).toEqual(rest(plain));
  });
});

describe('a verified date with a public timestamp and its receipt', () => {
  const file = JSON.parse(dateText) as Doc;
  const head = file['proof']['head'] as Head;
  const { receipt, record } = stamp(head, { genTime: '20261218100000Z' });
  const withAnchor = (r: string | undefined, rec: unknown = record): string => JSON.stringify({ ...file, anchor: rec, ...(r === undefined ? {} : { anchorReceipt: r }) });

  it('passes every check, says what the receipt named, and offers the digest and the reply to save', async () => {
    const r = await verifier.checkDateFile(withAnchor(receipt));
    expect(r.verdict.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(r.verdict.checks.find((c) => c.id === 'anchor')?.status).toBe('pass');
    expect(r.verdict.facts?.anchor).toEqual({ service: SERVICE, ref: record?.ref, anchoredAt: '2026-12-18T10:00:00.000Z', receipt: true });
    expect(r.receipt).toEqual({ digest: anchorDigest(head, sha256Hex), receiptHex: receipt });
  });

  it('passes with the record alone and offers nothing to save', async () => {
    const r = await verifier.checkDateFile(withAnchor(undefined));
    expect(r.verdict.ok).toBe(true);
    expect(r.verdict.facts?.anchor?.receipt).toBeUndefined();
    expect(r.receipt).toBeUndefined();
  });

  it('fails the anchor check, and only that, when the receipt names another digest or is cut short', async () => {
    const wrong = stamp(head, { digestHex: 'cd'.repeat(32), genTime: '20261218100000Z' }).receipt;
    for (const [bad, reason] of [[wrong, 'receipt-digest-mismatch'], [receipt.slice(0, receipt.length - 2), 'receipt-malformed']] as const) {
      const r = await verifier.checkDateFile(withAnchor(bad));
      expect(r.verdict.checks.filter((c) => c.status === 'fail')).toEqual([{ id: 'anchor', of: 'date', status: 'fail', reason }]);
      expect(r.receipt, reason).toBeUndefined();
    }
  });

  it('is not a file at all when a receipt has no record or is not hex', async () => {
    for (const text of [JSON.stringify({ ...file, anchorReceipt: receipt }), withAnchor('not hex'), withAnchor('')]) {
      const { verdict } = await verifier.checkDateFile(text);
      expect(verdict.checks.map((c) => c.id)).toEqual(['file']);
    }
  });
});

describe('the strings of the page', () => {
  it('cover every check a signed transcript can show, so no row reads as a missing string', () => {
    const r = signed(anchored(stamp(closedHead()).receipt, stamp(closedHead()).record));
    for (const c of r.verdict.checks) expect(Object.hasOwn(VERIFIER_COPY, `tx.verifier.tcheck.${c.id}`), c.id).toBe(true);
  });

  it('keep the receipt notes to what the page does: it reads the receipt, it does not check the service signature', () => {
    expect(VERIFIER_COPY['tx.verifier.receipt.read']).toMatch(/did not check the signature/);
    expect(VERIFIER_COPY['tx.verifier.no.receiptsig']).toMatch(/not verified/);
    expect(VERIFIER_COPY['tx.verifier.receipt.cmd']).toContain('openssl ts -verify');
    expect(VERIFIER_COPY['tx.verifier.receipt.cmd']).toContain('{digest}');
  });
});
