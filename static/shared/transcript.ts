// Transcript export and client-side verification (AT-09, technical-doc §3.3, §4.1 `inspector.export`).
// The hash chain is checked in this browser before anything is offered for download, and a saved file can be
// checked again later without the backend. Every piece of text from a transcript is escaped before it becomes HTML:
// probe text comes from the counterparty.
import { chainEnd, parseSignedTranscriptText, verifyChain } from '@veil/core';
import type { AnswerValue, SignedTranscript, TranscriptEntry } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import { t } from './copy';
import { formatCost } from './format';

export type Verification =
  | { ok: true; entries: number }
  | { ok: false; at: number }
  | { ok: false; invalid: true }
  /** A signed export whose entries do not end where its signed count and last hash say. */
  | { ok: false; ending: true };

export const verifyEntries = (entries: readonly TranscriptEntry[]): Verification => {
  const check = verifyChain(entries, sha256Hex);
  return check.ok ? { ok: true, entries: entries.length } : { ok: false, at: check.at };
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isAnswerValue(v: unknown): v is AnswerValue {
  return typeof v === 'boolean' || typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
}

/** Shape check for a parsed entry: enough that `verifyChain` can run. Anything it cannot hash fails the chain itself. */
function isEntry(v: unknown): v is TranscriptEntry {
  if (!isObject(v)) return false;
  const d = v.decision;
  return (
    typeof v.n === 'number' &&
    typeof v.ticket === 'string' &&
    typeof v.fileHash === 'string' &&
    typeof v.probeId === 'string' &&
    typeof v.probeText === 'string' &&
    typeof v.prevHash === 'string' &&
    typeof v.hash === 'string' &&
    isObject(d) &&
    (d.kind === 'release' || d.kind === 'refuse') &&
    (v.answer === undefined || isAnswerValue(v.answer))
  );
}

/** The file format: `{ v: 1, partner, scope, entries }`. An array of entries is accepted too. */
export function parseTranscriptText(text: string): TranscriptEntry[] | undefined {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return undefined;
  }
  const entries = Array.isArray(doc) ? doc : isObject(doc) ? doc.entries : undefined;
  return Array.isArray(entries) && entries.every(isEntry) ? (entries as TranscriptEntry[]) : undefined;
}

export function verifyTranscriptText(text: string): Verification {
  const entries = parseTranscriptText(text);
  return entries === undefined ? { ok: false, invalid: true } : verifyEntries(entries);
}

/**
 * The checks of a signed export that need only the hash used here: the chain, and that it ends where the signed count and last
 * hash say. The signature and the closing record need public-key and tree code, which the open verifier page holds
 * (`verifier/check.ts`); this site gets the file from its own backend, so the file is what that page is for.
 */
export function verifySignedEntries(doc: SignedTranscript): Verification {
  const v = verifyEntries(doc.entries);
  if (!v.ok) return v;
  const end = chainEnd(doc.entries);
  return end.count === doc.count && end.finalHash === doc.finalHash ? v : { ok: false, ending: true };
}

/** A saved file in either format: a signed export also gets the ending check; an older file the chain only. */
export function verifyTranscriptFile(text: string): Verification {
  const doc = parseSignedTranscriptText(text);
  return doc === undefined ? verifyTranscriptText(text) : verifySignedEntries(doc);
}

export function transcriptJson(partner: string, scope: string, entries: readonly TranscriptEntry[]): string {
  return JSON.stringify({ v: 1, partner, scope, entries }, null, 2);
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A readable, print-ready page: one row per entry. Static HTML, no script. */
export function transcriptHtml(title: string, entries: readonly TranscriptEntry[], verdict: string): string {
  const decisionText = (e: TranscriptEntry): string =>
    e.decision.kind === 'release'
      ? t('tx.insp.dec.release', { cost: formatCost(e.decision.costBits) })
      : t('tx.insp.dec.refuse', { rule: e.decision.rule });
  const rows = entries
    .map(
      (e) =>
        `<tr><td>${e.n}</td><td>${escapeHtml(e.ticket)}</td><td><code>${escapeHtml(e.probeText)}</code></td>` +
        `<td>${escapeHtml(decisionText(e))}</td>` +
        `<td>${e.answer === undefined ? '' : escapeHtml(JSON.stringify(e.answer))}</td>` +
        `<td><code>${escapeHtml(e.hash.slice(0, 16))}</code></td></tr>`,
    )
    .join('');
  const heads = (['n', 'ticket', 'probe', 'decision', 'answer', 'hash'] as const)
    .map((c) => `<th>${escapeHtml(t(`tx.insp.col.${c}`))}</th>`)
    .join('');
  return (
    `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(verdict)}</p>` +
    `<table border="1" cellpadding="4" cellspacing="0"><tr>${heads}</tr>${rows}</table>`
  );
}
