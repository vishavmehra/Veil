// The signed transcript (design-doc §15): a round trip on real hashes, real Ed25519 and a real witness log, and one failing check
// for each thing a person could change. The question each case answers: does the file still pass, and if not, which check says so.
import { describe, expect, it } from 'vitest';
import {
  appendEntry,
  buildSignedTranscript,
  closedDigestText,
  chainEnd,
  parseClosureNotice,
  parseSignedTranscript,
  parseSignedTranscriptText,
  transcriptSigningText,
  verifySignedTranscript,
  ZERO_HASH,
  type SignedTranscript,
} from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import { PRIMS, buildEntries, clone, makeTranscript, signText } from '../helpers/transcript-file';

const failed = (doc: SignedTranscript): string[] =>
  verifySignedTranscript(doc, PRIMS).checks.filter((c) => c.status === 'fail').map((c) => c.id);

describe('a signed transcript, as the owner exports it', () => {
  it('passes every check, states the facts, and is closed', () => {
    const { doc } = makeTranscript();
    const v = verifySignedTranscript(doc, PRIMS);
    expect(v.checks.map((c) => `${c.id}:${c.status}`)).toEqual([
      'chain:pass', 'ending:pass', 'key:pass', 'signature:pass', 'closed-head:pass', 'closed-inclusion:pass', 'closed-leaf:pass', 'closed-anchor:skipped',
    ]);
    expect(v.ok).toBe(true);
    expect(v.facts).toMatchObject({ entries: 5, released: 4, refused: 1, closed: true, scope: 'ticket:ACME-12', finalHash: doc.finalHash });
  });

  it('passes as an open transcript, with the closing check shown as not checked', () => {
    const v = verifySignedTranscript(makeTranscript({ closed: false }).doc, PRIMS);
    expect(v.ok).toBe(true);
    expect(v.checks.at(-1)).toEqual({ id: 'closed-leaf', status: 'skipped' });
    expect(v.facts?.closed).toBe(false);
  });

  it('survives being written to a file and read back', () => {
    const { doc } = makeTranscript();
    expect(parseSignedTranscriptText(JSON.stringify(doc, null, 2))).toEqual(doc);
    expect(verifySignedTranscript(parseSignedTranscript(clone(doc)) as SignedTranscript, PRIMS).ok).toBe(true);
  });

  it('signs an empty chain: zero entries and the all-zero hash', () => {
    const { doc } = makeTranscript({ entries: [], closed: false });
    expect(doc.count).toBe(0);
    expect(doc.finalHash).toBe(ZERO_HASH);
    expect(verifySignedTranscript(doc, PRIMS).ok).toBe(true);
  });

  it('names its signed bytes with a domain tag, so a signature on a head or an envelope is not a transcript signature', () => {
    const { doc } = makeTranscript();
    expect(JSON.parse(transcriptSigningText(doc))).toMatchObject({ kind: 'veil.transcript', v: 2 });
    expect(transcriptSigningText(doc)).not.toContain(doc.entries[0]?.probeText ?? 'x'); // the ending stands for the entries
  });
});

describe('what a change does to a signed transcript', () => {
  it('an entry changed in place breaks the chain at that entry, and nothing else', () => {
    const { doc } = makeTranscript();
    const d = clone(doc);
    (d.entries[2] as { answer: number }).answer = 0;
    const v = verifySignedTranscript(d, PRIMS);
    expect(failed(d)).toEqual(['chain', 'closed-leaf'].filter((id) => id === 'chain'));
    expect(v.checks.find((c) => c.id === 'chain')).toMatchObject({ status: 'fail', at: 2 });
  });

  it('a chain rebuilt after a change still fails: the ending is not the signed one', () => {
    const { doc } = makeTranscript();
    const rebuilt = doc.entries.slice(0, 2);
    for (const e of doc.entries.slice(2)) {
      rebuilt.push(appendEntry(rebuilt[rebuilt.length - 1], { ticket: e.ticket, fileHash: e.fileHash, probeId: e.probeId, probeText: e.probeText, decision: e.decision, answer: e.n === 3 ? 0 : (e.answer as number) }, sha256Hex));
    }
    const d = { ...clone(doc), entries: rebuilt };
    expect(failed(d)).toEqual(['ending', 'closed-leaf']);
  });

  it('a chain cut at the end still has an intact chain, which the signed length and last hash show', () => {
    const { doc } = makeTranscript();
    const d = { ...clone(doc), entries: doc.entries.slice(0, 3) };
    expect(failed(d)).toEqual(['ending', 'closed-leaf']);
  });

  it('an entry added at the end fails the same way', () => {
    const { doc } = makeTranscript({ closed: false });
    const more = appendEntry(doc.entries.at(-1), { ticket: 'ACME-12', fileHash: ZERO_HASH, probeId: 'px', probeText: 'from requests return count() in buckets [0, 5]', decision: { kind: 'release', costBits: 0 } }, sha256Hex);
    expect(failed({ ...clone(doc), entries: [...doc.entries, more] })).toEqual(['ending']);
  });

  it('changing the signed length or last hash to match a rebuilt chain fails the signature', () => {
    const { doc } = makeTranscript({ closed: false });
    const d = { ...clone(doc), entries: doc.entries.slice(0, 3) };
    const end = chainEnd(d.entries);
    expect(failed({ ...d, count: end.count, finalHash: end.finalHash })).toEqual(['signature']);
  });

  it('changing the time, the ticket, either company or the fingerprints fails the signature', () => {
    const { doc } = makeTranscript({ closed: false });
    const edits: ((d: SignedTranscript) => void)[] = [
      (d) => { d.at = '2026-12-18T11:00:00.000Z'; },
      (d) => { d.scope = 'ticket:ACME-13'; },
      (d) => { d.partner.org = 'c'.repeat(32); },
      (d) => { d.partner.fingerprint = 'cccccccccccccccc'; },
      (d) => { d.owner.fingerprint = 'cccccccccccccccc'; },
    ];
    for (const edit of edits) {
      const d = clone(doc);
      edit(d);
      expect(failed(d)).toEqual(['signature']);
    }
  });

  it("another company's key cannot sign as the owner, and the owner's id cannot be given to another key", () => {
    const owner = makeTranscript({ closed: false });
    const other = makeTranscript({ byte: 2, closed: false });
    const swapped = { ...clone(owner.doc), owner: { ...owner.doc.owner, signKey: other.doc.owner.signKey } };
    expect(failed(swapped)).toEqual(['key', 'signature']);
    // A different company signing the same entries is a different company's file: it passes, naming that company.
    const rebuilt = buildSignedTranscript({ owner: other.doc.owner, partner: owner.doc.partner, scope: owner.doc.scope, entries: owner.doc.entries, at: owner.doc.at }, (t) => signText(t, other.secretKey));
    expect(verifySignedTranscript(rebuilt, PRIMS).facts?.owner).toBe(other.doc.owner.org);
    expect(failed({ ...rebuilt, owner: { ...rebuilt.owner, org: owner.doc.owner.org } })).toEqual(['key', 'signature']);
  });

  it('a signature of the wrong shape or length is a failed signature, not a crash', () => {
    const { doc } = makeTranscript({ closed: false });
    expect(failed({ ...clone(doc), sig: '00' })).toEqual(['signature']);
    expect(failed({ ...clone(doc), owner: { ...doc.owner, signKey: 'zz' } })).toEqual(['key', 'signature']);
  });
});

describe('what a change does to the closing record', () => {
  it('a closing leaf for another ending fails: the file was closed at a different place', () => {
    const early = buildEntries().slice(0, 3);
    const { doc: earlyDoc } = makeTranscript({ entries: early });
    const { doc } = makeTranscript();
    expect(failed({ ...clone(doc), closed: earlyDoc.closed as NonNullable<SignedTranscript['closed']> })).toEqual(['closed-head', 'closed-inclusion', 'closed-leaf'].filter((id) => id !== 'closed-head' && id !== 'closed-inclusion'));
  });

  it('a changed leaf is no longer in the signed history', () => {
    const { doc } = makeTranscript();
    const d = clone(doc);
    (d.closed as NonNullable<SignedTranscript['closed']>).leaf.digest = '12345';
    expect(failed(d)).toEqual(['closed-inclusion', 'closed-leaf']);
  });

  it('a leaf of another kind or another ticket is refused even when it is in the history', () => {
    const made = makeTranscript();
    const other = clone(made.doc);
    (other.closed as NonNullable<SignedTranscript['closed']>).leaf = made.leaves[1] as NonNullable<SignedTranscript['closed']>['leaf'];
    // The path is for position 4; a leaf from another position fails inclusion, and is not a closing leaf either.
    expect(failed(other)).toEqual(['closed-inclusion', 'closed-leaf']);
  });

  it('a head signed by another key fails, and so does a head of another company', () => {
    const { doc } = makeTranscript();
    const foreign = makeTranscript({ byte: 2 }).doc;
    const d = clone(doc);
    (d.closed as NonNullable<SignedTranscript['closed']>).head = (foreign.closed as NonNullable<SignedTranscript['closed']>).head;
    expect(failed(d)).toContain('closed-head');
    const e = clone(doc);
    (e.closed as NonNullable<SignedTranscript['closed']>).head.size += 1;
    expect(failed(e)).toEqual(['closed-head', 'closed-inclusion']);
  });

  it('the closing digest names the owner, the ticket, the length and the last hash, so each change gives another digest', () => {
    const base = { owner: 'a'.repeat(32), scope: 'ticket:ACME-12', count: 5, finalHash: 'b'.repeat(64) };
    const text = closedDigestText(base);
    for (const change of [{ owner: 'c'.repeat(32) }, { scope: 'ticket:ACME-13' }, { count: 6 }, { finalHash: 'd'.repeat(64) }]) {
      expect(closedDigestText({ ...base, ...change })).not.toBe(text);
    }
    expect(closedDigestText(base)).toBe(text);
  });
});

describe('reading a file that is not a signed transcript', () => {
  it('returns undefined for each wrong shape, and never throws', () => {
    const { doc } = makeTranscript();
    const wrong: unknown[] = [
      null, 7, 'x', [], {}, { v: 1, entries: [] }, { ...doc, v: 3 }, { ...doc, sig: 'xyz' }, { ...doc, entries: [1] }, { ...doc, count: -1 },
      { ...doc, finalHash: 'short' }, { ...doc, owner: { ...doc.owner, signKey: 'aa' } }, { ...doc, partner: 7 }, { ...doc, closed: { leaf: 1 } },
      { ...doc, scope: 'x'.repeat(100) },
    ];
    for (const w of wrong) expect(parseSignedTranscript(w), JSON.stringify(w)?.slice(0, 40)).toBeUndefined();
    expect(parseSignedTranscriptText('not json')).toBeUndefined();
  });

  it('reads a closure notice only when every field is there', () => {
    const { doc } = makeTranscript();
    const closed = doc.closed as NonNullable<SignedTranscript['closed']>;
    const notice = { kind: 'transcript.closed', v: 1, scope: doc.scope, count: doc.count, finalHash: doc.finalHash, ...closed };
    expect(parseClosureNotice(notice)).toMatchObject({ scope: doc.scope, count: 5 });
    for (const bad of [{ ...notice, v: 2 }, { ...notice, kind: 'x' }, { ...notice, finalHash: 'zz' }, { ...notice, count: 1.5 }, { ...notice, head: 1 }, { ...notice, consistency: 3 }, null]) {
      expect(parseClosureNotice(bad)).toBeUndefined();
    }
  });
});
