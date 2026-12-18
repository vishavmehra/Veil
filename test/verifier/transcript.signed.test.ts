// The open verifier on the signed transcript sample it ships (made by `test/circuits/verifier.examples.test.ts` on the real gate,
// the real close and the real export): what passes, and what each kind of change does to it (AT-09). The older unsigned file
// still reads, with the chain only.
import { describe, expect, it } from 'vitest';
import transcriptText from '../../verifier/examples/transcript.json?raw';
import { checkTranscriptFile, checkTranscriptText, type TranscriptFileReport } from '../../verifier/check';

type Doc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test edits of a parsed sample file
const sample = (): Doc => JSON.parse(transcriptText) as Doc;
const signed = (d: Doc): Extract<TranscriptFileReport, { kind: 'signed' }> => {
  const r = checkTranscriptFile(JSON.stringify(d));
  if (r.kind !== 'signed') throw new Error('not read as a signed transcript');
  return r;
};
const failed = (d: Doc): string[] => signed(d).verdict.checks.filter((c) => c.status === 'fail').map((c) => c.id);

describe('the sample signed transcript', () => {
  it('passes every check, and states what it covers and that it is closed', () => {
    const { verdict } = signed(sample());
    expect(verdict.ok).toBe(true);
    expect(verdict.checks.map((c) => `${c.id}:${c.status}`)).toEqual([
      'chain:pass', 'ending:pass', 'key:pass', 'signature:pass', 'closed-head:pass', 'closed-inclusion:pass', 'closed-leaf:pass', 'closed-anchor:skipped',
    ]);
    expect(verdict.facts).toMatchObject({ entries: 5, released: 4, refused: 1, scope: 'ticket:ACME-142', closed: true });
  });

  it('is still read by the older chain-only check, with the same counts', () => {
    expect(checkTranscriptText(transcriptText)).toMatchObject({ kind: 'intact', entries: 5, released: 4, refused: 1 });
  });

  it('fails the signature when the partner, the ticket or the time is rewritten, and the key check when the owner is', () => {
    expect(failed({ ...sample(), partner: { ...sample()['partner'], org: 'd'.repeat(32) } })).toEqual(['signature']);
    expect(failed({ ...sample(), scope: 'ticket:OTHER-1' })).toContain('signature');
    expect(failed({ ...sample(), at: '2026-01-01T00:00:00.000Z' })).toEqual(['signature']);
    expect(failed({ ...sample(), owner: { ...sample()['owner'], org: 'd'.repeat(32) } })).toContain('key');
  });

  it('fails when the end is cut off, and fails again when the count and last hash are rewritten to hide it', () => {
    for (const keep of [4, 3, 1]) {
      const cut = sample();
      cut['entries'] = (cut['entries'] as Doc[]).slice(0, keep);
      expect(failed(cut), `cut to ${keep}`).toContain('ending');
      cut['count'] = keep;
      cut['finalHash'] = (cut['entries'] as Doc[])[keep - 1]?.['hash'];
      expect(failed(cut), `refit at ${keep}`).toEqual(expect.arrayContaining(['signature', 'closed-leaf']));
    }
  });

  it('fails at the first entry that was changed, moved or removed', () => {
    const changed = sample();
    (changed['entries'] as Doc[])[2]!['answer'] = 0;
    expect(signed(changed).verdict.checks.find((c) => c.id === 'chain')).toMatchObject({ status: 'fail', at: 2 });
    const removed = sample();
    (removed['entries'] as Doc[]).splice(1, 1);
    expect(failed(removed)).toContain('chain');
  });

  it('fails when the closing record is changed or does not belong to the exchange', () => {
    const digest = sample();
    digest['closed']['leaf']['digest'] = '1';
    expect(failed(digest).filter((id) => id.startsWith('closed'))).not.toEqual([]);
    const subject = sample();
    subject['closed']['leaf']['subject'] = 'ticket:OTHER-1';
    expect(failed(subject).filter((id) => id.startsWith('closed'))).not.toEqual([]);
  });

  it('passes as an open, signed file when the closing record is removed: the page says so, and says what that does not show', () => {
    const open = sample();
    delete open['closed'];
    const { verdict } = signed(open);
    expect(verdict.ok).toBe(true);
    expect(verdict.facts?.closed).toBe(false);
    expect(verdict.checks.find((c) => c.id === 'closed-leaf')?.status).toBe('skipped');
  });
});

describe('an older, unsigned transcript file', () => {
  it('is read with the chain check only', () => {
    const old = JSON.stringify({ v: 1, partner: 'p', scope: 'ticket:ACME-142', entries: sample()['entries'] });
    expect(checkTranscriptFile(old)).toEqual({ kind: 'unsigned', verdict: expect.objectContaining({ kind: 'intact', entries: 5 }) });
  });

  it('is invalid when it is not a transcript at all', () => {
    for (const text of ['', 'nope', '{}', '{"v": 2}']) {
      expect(checkTranscriptFile(text), text).toEqual({ kind: 'unsigned', verdict: { kind: 'invalid' } });
    }
  });
});
