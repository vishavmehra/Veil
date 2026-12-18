// Transcript export and client-side verification (AT-09), and the answer formatting the screens use.
import { describe, expect, it } from 'vitest';
import { appendEntry, HAR_SCHEMA } from '@veil/core';
import type { OutputShape, TranscriptEntry } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import { formatAnswer, formatCost } from '../../static/shared/format';
import {
  escapeHtml,
  parseTranscriptText,
  transcriptHtml,
  transcriptJson,
  verifyEntries,
  verifyTranscriptText,
} from '../../static/shared/transcript';

function chainOf(n: number): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (let i = 0; i < n; i++) {
    entries.push(
      appendEntry(
        entries[i - 1],
        {
          ticket: 'ACME-12',
          fileHash: 'f'.repeat(64),
          probeId: `p${i}`,
          probeText: 'from requests return exists() as bool',
          decision: { kind: 'release', costBits: i % 2 },
          answer: i % 2 === 0,
        },
        sha256Hex,
      ),
    );
  }
  return entries;
}

describe('transcript verification (AT-09)', () => {
  it('accepts an intact chain, including one read back from an exported file', () => {
    const entries = chainOf(5);
    expect(verifyEntries(entries)).toEqual({ ok: true, entries: 5 });
    expect(verifyTranscriptText(transcriptJson('partner', 'ticket:ACME-12', entries))).toEqual({ ok: true, entries: 5 });
  });

  it('names the entry where an edited file stops verifying', () => {
    const doc = JSON.parse(transcriptJson('partner', 'ticket:ACME-12', chainOf(5))) as { entries: TranscriptEntry[] };
    const forged = doc.entries[2];
    if (forged === undefined) throw new Error('fixture');
    forged.answer = !forged.answer;
    expect(verifyTranscriptText(JSON.stringify(doc))).toEqual({ ok: false, at: 2 });
  });

  it('notices a removed entry in the middle, and a file that is not a transcript', () => {
    const entries = chainOf(4);
    expect(verifyEntries([entries[0], entries[2], entries[3]].filter((e): e is TranscriptEntry => e !== undefined))).toEqual({ ok: false, at: 1 });
    expect(verifyTranscriptText('{"hello": 1}')).toEqual({ ok: false, invalid: true });
    expect(verifyTranscriptText('not json')).toEqual({ ok: false, invalid: true });
    expect(parseTranscriptText('[{"n": 0}]')).toBeUndefined();
  });

  it('escapes every piece of text in the readable page: probe text comes from the counterparty', () => {
    const [entry] = chainOf(1);
    if (entry === undefined) throw new Error('fixture');
    const hostile = { ...entry, probeText: '<script>alert(1)</script>', ticket: '"><img src=x>' };
    const html = transcriptHtml('t<i>', [hostile], 'v');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<i>');
    expect(escapeHtml(`&<>"'`)).toBe('&#38;&#60;&#62;&#34;&#39;');
  });
});

describe('answer formatting', () => {
  const dict = HAR_SCHEMA.dictionaries;

  it('shows bool, bucket, dictionary and grouped answers in words', () => {
    expect(formatAnswer({ kind: 'bool' }, true, dict)).toBe('Yes');
    expect(formatAnswer({ kind: 'bool' }, false, dict)).toBe('No');
    const buckets: OutputShape = { kind: 'buckets', edges: [0, 1, 5, 20] };
    expect(formatAnswer(buckets, 0, dict)).toBe('Exactly 0');
    expect(formatAnswer(buckets, 2, dict)).toBe('Between 5 and 19');
    expect(formatAnswer(buckets, 3, dict)).toBe('20 or more');
    expect(formatAnswer({ kind: 'dict', dict: 'endpoints' }, 1, dict)).toBe('auth.login');
    expect(formatAnswer({ kind: 'dict', dict: 'endpoints' }, 0, dict)).toBe('Other');
    expect(formatAnswer({ kind: 'grouped', by: 'method', groups: 2, inner: { kind: 'bool' } }, [1, 0], dict)).toBe(
      'Group 1: Yes; Group 2: No',
    );
  });

  it('prices answers in plain words', () => {
    expect(formatCost(0)).toBe('No cost');
    expect(formatCost(1)).toBe('1 bit');
    expect(formatCost(3)).toBe('3 bits');
  });
});
