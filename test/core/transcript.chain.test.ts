import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { sha256Hex } from '../helpers/sha256';
import { appendEntry, verifyChain, ZERO_HASH } from '../../packages/core/src/transcript/chain';
import type { TranscriptFields } from '../../packages/core/src/transcript/chain';
import { canonicalJson } from '../../packages/core/src/util/canonical-json';
import type { TranscriptEntry } from '../../packages/core/src/types/answer';

// AT-09 core: the transcript is a hash chain; changing any byte of any entry breaks verification at that entry.

const fieldsOf = (i: number): TranscriptFields => {
  switch (i % 4) {
    case 0:
      return {
        ticket: 'ACME-12',
        fileHash: sha256Hex(`file-${i}`),
        probeId: `p${i}`,
        probeText: `count(status == 401) > ${i}`,
        decision: { kind: 'release', costBits: 0 },
        answer: true,
      };
    case 1:
      return {
        ticket: 'ACME-12',
        fileHash: sha256Hex(`file-${i}`),
        probeId: `p${i}`,
        probeText: 'exists(header("Authorization") == "x")',
        decision: { kind: 'release', costBits: 1 },
        answer: [0, 2, 1],
      };
    case 2:
      return {
        ticket: 'ACME-12',
        fileHash: sha256Hex(`file-${i}`),
        probeId: `p${i}`,
        probeText: 'count(path == "/login")',
        decision: { kind: 'refuse', rule: 'no-declassifier', detail: 'secret result needs a declassifier' },
      };
    default:
      return {
        ticket: 'ACME-12',
        fileHash: sha256Hex(`file-${i}`),
        probeId: `p${i}`,
        probeText: 'same(header("X-Id"))',
        decision: { kind: 'release', costBits: 1 },
        answer: 3,
      };
  }
};

const build = (n: number): TranscriptEntry[] => {
  const out: TranscriptEntry[] = [];
  for (let i = 0; i < n; i++) out.push(appendEntry(out[i - 1], fieldsOf(i), sha256Hex));
  return out;
};

const clone = (entries: TranscriptEntry[]): TranscriptEntry[] => structuredClone(entries);

describe('appendEntry', () => {
  it('starts the chain at n = 0 with 64 zeros as prevHash', () => {
    const e = appendEntry(undefined, fieldsOf(0), sha256Hex);
    expect(ZERO_HASH).toBe('0'.repeat(64));
    expect(e.n).toBe(0);
    expect(e.prevHash).toBe('0'.repeat(64));
    expect(e.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('links each entry to the one before it', () => {
    const [a, b, c] = build(3) as [TranscriptEntry, TranscriptEntry, TranscriptEntry];
    expect([a.n, b.n, c.n]).toEqual([0, 1, 2]);
    expect(b.prevHash).toBe(a.hash);
    expect(c.prevHash).toBe(b.hash);
  });

  it('hashes the canonical JSON of every field except hash', () => {
    const f = fieldsOf(1);
    const e = appendEntry(undefined, f, sha256Hex);
    const expected = sha256Hex(canonicalJson({ n: 0, prevHash: ZERO_HASH, ...f }));
    expect(e.hash).toBe(expected);
  });

  it('carries the supplied fields through unchanged', () => {
    const f = fieldsOf(0);
    expect(appendEntry(undefined, f, sha256Hex)).toMatchObject(f);
  });

  it('omits answer when there is none, and a missing answer differs from a present one', () => {
    const f = fieldsOf(2);
    const e = appendEntry(undefined, f, sha256Hex);
    expect('answer' in e).toBe(false);
    const withAnswer = appendEntry(undefined, { ...f, answer: false }, sha256Hex);
    expect(withAnswer.hash).not.toBe(e.hash);
    // false is a real answer, not "none".
    expect(withAnswer.answer).toBe(false);
  });

  it('cannot be tricked into overriding n, prevHash or hash through extra fields', () => {
    const sneaky = {
      ...fieldsOf(0),
      n: 99,
      prevHash: 'f'.repeat(64),
      hash: 'e'.repeat(64),
    } as TranscriptFields;
    const e = appendEntry(undefined, sneaky, sha256Hex);
    expect(e.n).toBe(0);
    expect(e.prevHash).toBe(ZERO_HASH);
    expect(e.hash).toBe(appendEntry(undefined, fieldsOf(0), sha256Hex).hash);
  });

  it('is deterministic', () => {
    expect(build(5)).toEqual(build(5));
  });

  it('produces different hashes when the previous hash differs', () => {
    const a = build(2);
    const b = clone(a);
    b[0] = appendEntry(undefined, { ...fieldsOf(0), probeText: 'different' }, sha256Hex);
    expect(appendEntry(a[0], fieldsOf(1), sha256Hex).hash).not.toBe(
      appendEntry(b[0], fieldsOf(1), sha256Hex).hash,
    );
  });
});

describe('verifyChain', () => {
  it('accepts the empty chain and valid chains of several lengths', () => {
    expect(verifyChain([], sha256Hex)).toEqual({ ok: true });
    for (const n of [1, 2, 5, 12]) expect(verifyChain(build(n), sha256Hex)).toEqual({ ok: true });
  });

  it('accepts entries that went through JSON storage and back', () => {
    const stored = JSON.parse(JSON.stringify(build(6))) as TranscriptEntry[];
    expect(verifyChain(stored, sha256Hex)).toEqual({ ok: true });
  });

  it('ignores fields outside the TranscriptEntry type, such as a storage version tag', () => {
    const entries = build(3).map((e) => ({ ...e, v: 1 })) as TranscriptEntry[];
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: true });
  });

  // One tamper per field of each entry: every kind of entry (release with answer, refusal, array answer, scalar answer).
  const tampers: [string, (e: TranscriptEntry) => void][] = [
    ['n', (e) => void (e.n += 1)],
    ['ticket', (e) => void (e.ticket = e.ticket.slice(0, -1) + '3')],
    ['fileHash', (e) => void (e.fileHash = (e.fileHash[0] === 'a' ? 'b' : 'a') + e.fileHash.slice(1))],
    ['probeId', (e) => void (e.probeId += 'x')],
    ['probeText', (e) => void (e.probeText = e.probeText.replace(/.$/, (c) => (c === 'x' ? 'y' : 'x')))],
    [
      'decision',
      (e) => {
        e.decision =
          e.decision.kind === 'release'
            ? { kind: 'release', costBits: e.decision.costBits + 1 }
            : { kind: 'refuse', rule: 'parse-error', detail: e.decision.detail };
      },
    ],
    [
      'answer',
      (e) => {
        if (e.answer === undefined) e.answer = true;
        else if (typeof e.answer === 'boolean') e.answer = !e.answer;
        else if (typeof e.answer === 'number') e.answer += 1;
        else e.answer = [...e.answer, 0];
      },
    ],
    ['prevHash', (e) => void (e.prevHash = (e.prevHash[0] === 'a' ? 'b' : 'a') + e.prevHash.slice(1))],
    ['hash', (e) => void (e.hash = e.hash.slice(0, -1) + (e.hash.endsWith('a') ? 'b' : 'a'))],
  ];

  it.each(tampers)('detects a change to %s of any entry, at that entry', (_field, tamper) => {
    const n = 8;
    for (let k = 0; k < n; k++) {
      const entries = clone(build(n));
      tamper(entries[k] as TranscriptEntry);
      expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: k });
    }
  });

  it('detects a single flipped bit in any character of any entry hash or probe text (property)', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9 }),
        fc.integer({ min: 0, max: 63 }),
        fc.boolean(),
        (k, pos, onHash) => {
          const entries = clone(build(10));
          const e = entries[k] as TranscriptEntry;
          if (onHash) {
            const c = e.hash.charAt(pos);
            e.hash = e.hash.slice(0, pos) + (c === '0' ? '1' : '0') + e.hash.slice(pos + 1);
          } else {
            const at = pos % e.probeText.length;
            const c = e.probeText.charCodeAt(at);
            e.probeText = e.probeText.slice(0, at) + String.fromCharCode(c ^ 1) + e.probeText.slice(at + 1);
          }
          expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: k });
        },
      ),
    );
  });

  it('detects a removed entry at the gap', () => {
    for (let k = 0; k < 6; k++) {
      const entries = clone(build(6));
      entries.splice(k, 1);
      // Removing the last entry leaves a valid shorter chain: truncation needs an external anchor, not this check.
      expect(verifyChain(entries, sha256Hex)).toEqual(k === 5 ? { ok: true } : { ok: false, at: k });
    }
  });

  it('detects swapped entries at the first swapped position', () => {
    const entries = clone(build(6));
    const tmp = entries[2] as TranscriptEntry;
    entries[2] = entries[3] as TranscriptEntry;
    entries[3] = tmp;
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: 2 });
  });

  it('detects a duplicated entry', () => {
    const entries = clone(build(4));
    entries.splice(2, 0, clone([entries[1] as TranscriptEntry])[0] as TranscriptEntry);
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: 2 });
  });

  it('detects a chain that does not start at n = 0 with the zero prevHash', () => {
    const entries = build(3).slice(1);
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: 0 });
  });

  it('detects a rewritten history even when the attacker recomputes the later hashes of the tampered entry only', () => {
    const entries = clone(build(5));
    const e = entries[2] as TranscriptEntry;
    e.probeText = 'count(everything)';
    e.hash = appendEntry(entries[1], { ...fieldsOf(2), probeText: 'count(everything)' }, sha256Hex).hash;
    // Entry 2 is now internally consistent; entry 3 still points at the old hash.
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: 3 });
  });

  it('reports a malformed entry as a failure at that index instead of throwing', () => {
    const entries = clone(build(4));
    (entries[1] as { answer?: unknown }).answer = 1.5; // not a safe integer, so not canonicalisable
    expect(verifyChain(entries, sha256Hex)).toEqual({ ok: false, at: 1 });
    const holes = clone(build(3));
    (holes[2] as { decision: unknown }).decision = undefined;
    expect(verifyChain(holes, sha256Hex)).toEqual({ ok: false, at: 2 });
  });

  it('uses only the supplied hash function', () => {
    const calls: string[] = [];
    const spy = (s: string): string => {
      calls.push(s);
      return sha256Hex(s);
    };
    const entries = build(3);
    verifyChain(entries, spy);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toBe(canonicalJson({ ...fieldsOf(0), n: 0, prevHash: ZERO_HASH }));
  });
});
