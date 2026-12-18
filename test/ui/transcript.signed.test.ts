// The browser-side checks of a signed export (static/shared/transcript.ts): the chain and where it ends, both needing only the
// hash the page already holds. The signature and the closing record are the open verifier's (test/verifier/transcript.signed.test.ts).
import { describe, expect, it } from 'vitest';
import type { Crossing } from '@veil/core';
import { receivedProofIds } from '../../static/shared/received-bounds';
import { transcriptJson, verifySignedEntries, verifyTranscriptFile } from '../../static/shared/transcript';
import { clone, makeTranscript } from '../helpers/transcript-file';

const { doc } = makeTranscript();

describe('verifySignedEntries', () => {
  it('passes a whole export and says how many entries it has', () => {
    expect(verifySignedEntries(doc)).toEqual({ ok: true, entries: 5 });
  });

  it('fails at the first entry that was changed', () => {
    const d = clone(doc);
    (d.entries[2] as { answer?: number }).answer = 9;
    expect(verifySignedEntries(d)).toEqual({ ok: false, at: 2 });
  });

  it('fails a chain cut at the tail, or extended, because the signed count and last hash say where it ends', () => {
    expect(verifySignedEntries({ ...doc, entries: doc.entries.slice(0, 3) })).toEqual({ ok: false, ending: true });
    expect(verifySignedEntries({ ...doc, entries: [...doc.entries, doc.entries[0]!] })).toMatchObject({ ok: false });
  });
});

describe('verifyTranscriptFile', () => {
  it('reads a signed file as text and applies the ending check', () => {
    expect(verifyTranscriptFile(JSON.stringify(doc))).toEqual({ ok: true, entries: 5 });
    expect(verifyTranscriptFile(JSON.stringify({ ...doc, entries: doc.entries.slice(0, 2) }))).toEqual({ ok: false, ending: true });
  });

  it('keeps the old behaviour for an unsigned file: chain only, so a cut tail still passes', () => {
    const old = transcriptJson('p', 'ticket:ACME-12', doc.entries.slice(0, 3));
    expect(verifyTranscriptFile(old)).toEqual({ ok: true, entries: 3 });
    expect(verifyTranscriptFile('{"hello": 1}')).toEqual({ ok: false, invalid: true });
  });
});

describe('receivedProofIds', () => {
  const proof = (n: number, ref: string, milestoneRef: string): Crossing => ({
    n, at: `2026-12-18T09:0${n}:00Z`, kind: 'proof', ref, costBits: 4, verifiedBound: { days: 5, issueKey: 'CUST-7', milestoneRef },
  });

  it('names the proof behind the newest verified date of each milestone, and no proof this site sent', () => {
    const sent: Crossing = { n: 3, at: 'x', kind: 'proof', ref: 'sent', costBits: 4 };
    const ids = receivedProofIds([proof(0, 'old', 'm1'), proof(1, 'other', 'm2'), proof(2, 'new', 'm1'), sent]);
    expect([...ids]).toEqual([['m1', 'new'], ['m2', 'other']]);
  });
});
