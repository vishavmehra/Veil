// English to a draft question (roadmap §2.2 #11). Fixed patterns match the words a person wrote against what the schema
// itself names: its fields and the entries of its dictionaries. The draft is built only from those names, whole numbers
// and header names read from the English; no other word is copied into it, so nothing typed can become probe syntax
// (grammar, P-1). No model, no file, no clock: the same words and schema always give the same draft (I-1, I-6, P-8).
// The draft is text for a person to read and edit. It is never sent from here; sending goes through the normal gate.
import { MAX_IN_LIST, MAX_PROBE_CHARS, MAX_WITHIN_MS } from '../config';
import { ProbeError } from '../errors';
import { dictionary } from '../probe/cost';
import { parseProbe } from '../probe/parser';
import { typeProbe } from '../probe/typer';
import type { Schema } from '../types/labels';
import {
  ARTICLES, CLAUSE_END, COUNT_CUES, ERROR_WORDS, FASTER, GENERIC, HEADER_ALIASES, NEG_HEADER, POS_HEADER, SAME_CUES,
  SLOWER, STOP, STRICT, tokenize, UNIT_MS, wordIs, type Word,
} from './english-words';

export type EnglishIntent = 'count' | 'exists' | 'same';

export interface EnglishDraft {
  text: string;
  intent: EnglishIntent;
}

/** `nothing-understood`: no part of the question was recognised. `unclear`: a word that changes the meaning was left over. */
export type EnglishProblem = 'nothing-understood' | 'unclear';

export interface EnglishResult {
  drafts: EnglishDraft[];
  /** Words that were not used, in order, so the person sees what the draft does not say. */
  unused: string[];
  problem?: EnglishProblem;
}

// CONFIG-GAP: config-thresholds.md has no entry for these four. 2,000 ms is the "soon after" window the demo pack
// uses; the edges are the ones most of its count probes use; the last two only bound what is shown back.
const DEFAULT_WITHIN_MS = 2_000;
const DEFAULT_EDGES = '[0, 1, 5]';
const UNUSED_SHOWN = 12;
const WORD_SHOWN = 24;

interface Ctx {
  words: Word[];
  used: Set<number>;
  schema: Schema;
}
type Scope = ReadonlySet<number>;

const word = (c: Ctx, i: number): string => c.words[i]?.w ?? '';
const free = (c: Ctx, scope: Scope, i: number): boolean => scope.has(i) && !c.used.has(i);
const mark = (c: Ctx, ...at: number[]): void => {
  for (const i of at) c.used.add(i);
};
const hasField = (schema: Schema, name: string): boolean => schema.fields.some((f) => f.name === name);
const quote = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const int = (s: string): number | undefined => (/^\d{1,9}$/.test(s) ? Number(s) : undefined);
const own = <T>(rec: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(rec, key) ? rec[key] : undefined;

// ---- fields named by the schema: dictionary words -------------------------------------------------------------

interface Hit {
  fieldIndex: number;
  field: string;
  entry: string;
  at: number;
  len: number;
}

function dictHits(c: Ctx, scope: Scope): Hit[] {
  const hits: Hit[] = [];
  c.schema.fields.forEach((f, fieldIndex) => {
    if (f.type.kind !== 'dict') return;
    for (const entry of dictionary(c.schema.dictionaries, f.type.dict) ?? []) {
      const tokens = entry.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      // An entry written in capitals (GET, E_AUTH_EXPIRED) must be written in capitals: "get" is usually a verb.
      const needUp = /[A-Z]/.test(entry) && entry === entry.toUpperCase();
      if (GENERIC.has(entry) || tokens.length === 0) continue;
      for (const at of scope) {
        if (tokens.every((t, k) => scope.has(at + k) && wordIs(c.words[at + k], t, needUp))) {
          hits.push({ fieldIndex, field: f.name, entry, at, len: tokens.length });
        }
      }
    }
  });
  return hits;
}

/** Longest phrase first, then the earlier schema field ("api" is a kind before it is a host). Several values of one field are "either". */
function dictPreds(c: Ctx, scope: Scope): string[] {
  const byField = new Map<number, Hit[]>();
  for (const h of dictHits(c, scope).sort((a, b) => b.len - a.len || a.fieldIndex - b.fieldIndex || a.at - b.at)) {
    const span = Array.from({ length: h.len }, (_, k) => h.at + k);
    if (span.some((i) => c.used.has(i))) continue;
    mark(c, ...span);
    byField.set(h.fieldIndex, [...(byField.get(h.fieldIndex) ?? []), h]);
  }
  return [...byField.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, hs]) => {
      const entries = [...new Set(hs.sort((a, b) => a.at - b.at).map((h) => h.entry))].slice(0, MAX_IN_LIST);
      const field = hs[0]?.field ?? '';
      return entries.length === 1 ? `${field} == ${quote(entries[0] ?? '')}` : `${field} in [${entries.map(quote).join(', ')}]`;
    });
}

// ---- durations, header presence, status -----------------------------------------------------------------------

/** "slower than 3 seconds", "under 200 ms": a number with a unit after a comparing word. */
function durationPreds(c: Ctx, scope: Scope): string[] {
  const preds: string[] = [];
  if (!hasField(c.schema, 'duration_ms')) return preds;
  for (const i of [...scope].sort((a, b) => a - b)) {
    const w = word(c, i);
    const op = SLOWER.has(w) ? '>' : FASTER.has(w) ? '<' : undefined;
    if (op === undefined || !free(c, scope, i)) continue;
    let j = i + 1;
    if (word(c, j) === 'than' && free(c, scope, j)) j++;
    else if (w === 'more' || w === 'less') continue;
    const n = int(word(c, j));
    const unit = own(UNIT_MS, word(c, j + 1));
    if (n === undefined || unit === undefined || !free(c, scope, j) || !free(c, scope, j + 1)) continue;
    preds.push(`duration_ms ${op} ${n * unit}`);
    for (let k = i; k <= j + 1; k++) mark(c, k);
  }
  return preds;
}

/** "without an authorization header" is has_header("authorization") == 0; "with a cookie header" is == 1. */
function headerPreds(c: Ctx, scope: Scope): string[] {
  const preds: string[] = [];
  if (!hasField(c.schema, 'has_header.*')) return preds;
  for (const h of [...scope].sort((a, b) => a - b)) {
    if (!['header', 'headers'].includes(word(c, h))) continue;
    const artAt = ARTICLES.has(word(c, h - 2)) ? h - 2 : undefined;
    const polAt = artAt === undefined ? h - 2 : h - 3;
    const raw = word(c, h - 1);
    const name = own(HEADER_ALIASES, raw) ?? raw;
    const present = POS_HEADER.has(word(c, polAt)) ? 1 : NEG_HEADER.has(word(c, polAt)) ? 0 : undefined;
    const span = [polAt, ...(artAt === undefined ? [] : [artAt]), h - 1, h];
    if (present === undefined || !/^[a-z0-9]{1,32}$/.test(name) || STOP.has(name)) continue;
    if (!span.every((i) => free(c, scope, i))) continue;
    preds.push(`has_header(${quote(name)}) == ${present}`);
    mark(c, ...span);
  }
  return preds;
}

/** 401, 5xx, "server errors", "client errors", and a bare "errors" or "failed". Several are "either". */
function statusPreds(c: Ctx, scope: Scope): string[] {
  if (!hasField(c.schema, 'status')) return [];
  const numbers: number[] = [];
  const classes: string[] = [];
  const order = [...scope].sort((a, b) => a - b);
  const takeError = (i: number): void => {
    if (free(c, scope, i) && ERROR_WORDS.has(word(c, i))) mark(c, i);
  };
  const addClass = (pred: string, ...at: number[]): void => {
    if (!classes.includes(pred)) classes.push(pred);
    mark(c, ...at);
  };
  for (const i of order) {
    if (c.used.has(i)) continue;
    const w = word(c, i);
    const n = /^([1-5]\d\d)s?$/.exec(w);
    const next = ERROR_WORDS.has(word(c, i + 1)) && free(c, scope, i + 1) ? [i + 1] : [];
    if (n !== null) {
      if (!numbers.includes(Number(n[1]))) numbers.push(Number(n[1]));
      mark(c, i);
      takeError(i - 1);
      takeError(i + 1);
    } else if (/^5xx$/.test(w) || (w === 'server' && next.length > 0)) addClass('status >= 500', i, ...next);
    else if (/^4xx$/.test(w) || (w === 'client' && next.length > 0)) addClass('status >= 400 and status < 500', i, ...next);
  }
  for (const i of order) if (free(c, scope, i) && ERROR_WORDS.has(word(c, i))) addClass('status >= 400', i);
  const atoms = [
    ...(numbers.length === 0 ? [] : [numbers.length === 1 ? `status == ${numbers[0]}` : `status in [${numbers.join(', ')}]`]),
    ...classes,
  ];
  if (atoms.length < 2) return atoms;
  return [`(${atoms.map((a) => (a.includes(' and ') ? `(${a})` : a)).join(' or ')})`];
}

const extract = (c: Ctx, scope: Scope): string[] => [
  ...dictPreds(c, scope),
  ...durationPreds(c, scope),
  ...headerPreds(c, scope),
  ...statusPreds(c, scope),
];

// ---- before / after, and the form of the answer ---------------------------------------------------------------

function withinClause(c: Ctx): { at: number; ms: number } | undefined {
  for (let i = 0; i + 2 < c.words.length; i++) {
    const n = int(word(c, i + 1));
    const unit = own(UNIT_MS, word(c, i + 2));
    if (word(c, i) !== 'within' || n === undefined || unit === undefined) continue;
    if (n * unit >= 1 && n * unit <= MAX_WITHIN_MS) return { at: i, ms: n * unit };
  }
  return undefined;
}

/** "after token refresh within 5 seconds": the words up to the end of the clause are the inner condition. */
function windowOf(c: Ctx, all: Scope): { text: string; outer: Scope } | undefined {
  const at = c.words.findIndex((w) => ['after', 'before', 'following'].includes(w.w));
  if (at < 0) return undefined;
  let end = at + 1;
  while (end < c.words.length && !CLAUSE_END.has(word(c, end))) end++;
  const clause = withinClause(c);
  const reserved = new Set(clause === undefined ? [] : [clause.at, clause.at + 1, clause.at + 2]);
  const inner = new Set([...all].filter((i) => i > at && i < end && !reserved.has(i)));
  const parts = extract(c, inner);
  if (parts.length === 0) return undefined;
  mark(c, at, ...reserved);
  const dir = word(c, at) === 'before' ? 'before' : 'after';
  const outer = new Set([...all].filter((i) => (i < at || i >= end) && !reserved.has(i)));
  return { text: `${dir}(${parts.join(' and ')}, within ${clause?.ms ?? DEFAULT_WITHIN_MS}ms)`, outer };
}

/** The Secret headers the schema lists, e.g. cookie: the only ones same(...) may compare in a draft. */
function sameHeader(c: Ctx): { name: string; at: number[] } | undefined {
  const names = c.schema.fields
    .filter((f) => f.name.startsWith('header.') && !f.name.endsWith('*'))
    .map((f) => f.name.slice('header.'.length))
    .sort((a, b) => (b.match(/[a-z0-9]+/g)?.length ?? 0) - (a.match(/[a-z0-9]+/g)?.length ?? 0));
  for (const name of names) {
    const tokens = name.match(/[a-z0-9]+/g) ?? [];
    const ok = (i: number, t: string): boolean => !c.used.has(i) && (word(c, i) === t || own(HEADER_ALIASES, word(c, i)) === t);
    for (let i = 0; i + tokens.length <= c.words.length; i++) {
      if (tokens.every((t, k) => ok(i + k, t))) return { name, at: tokens.map((_, k) => i + k) };
    }
  }
  return undefined;
}

function outputOf(c: Ctx): { clause: string; intent: EnglishIntent } {
  const sameAt = c.words.findIndex((w, i) => SAME_CUES.has(w.w) && !c.used.has(i));
  const header = sameAt < 0 ? undefined : sameHeader(c);
  if (sameAt >= 0 && header !== undefined) {
    mark(c, sameAt, ...header.at);
    const last = header.at[header.at.length - 1] ?? sameAt;
    if (word(c, last + 1) === 'header' && !c.used.has(last + 1)) mark(c, last + 1);
    const h = quote(header.name);
    return { intent: 'same', clause: `same(first.header(${h}), last.header(${h})) as bool` };
  }
  const how = c.words.findIndex((w, i) => w.w === 'how' && word(c, i + 1) === 'many' && !c.used.has(i) && !c.used.has(i + 1));
  const cue = c.words.findIndex((w, i) => COUNT_CUES.has(w.w) && !c.used.has(i));
  if (how >= 0) mark(c, how, how + 1);
  else if (cue >= 0) mark(c, cue);
  return how >= 0 || cue >= 0
    ? { intent: 'count', clause: `count() in buckets ${DEFAULT_EDGES}` }
    : { intent: 'exists', clause: 'exists() as bool' };
}

/**
 * A draft question for `english`, in the language of `schema`, or no draft and the reason. Drafts are parsed and typed
 * by the real parser and typer before they are returned. Words that change a question's meaning ("not", "within",
 * "after", "same") are never dropped silently: if one is left over there is no draft. Everything else left over is
 * listed in `unused`.
 */
export function draftFromEnglish(english: string, schema: Schema): EnglishResult {
  const c: Ctx = { words: tokenize(english.slice(0, MAX_PROBE_CHARS)), used: new Set(), schema };
  const all = new Set(c.words.keys());
  const win = windowOf(c, all);
  const preds = [...extract(c, win?.outer ?? all), ...(win === undefined ? [] : [win.text])];
  const out = outputOf(c);

  const left = c.words.filter((w, i) => !c.used.has(i) && !STOP.has(w.w)).map((w) => w.w);
  const unused = [...new Set(left)].slice(0, UNUSED_SHOWN).map((w) => w.slice(0, WORD_SHOWN));
  if (left.some((w) => STRICT.has(w))) return { drafts: [], unused, problem: 'unclear' };
  if (preds.length === 0 && out.intent !== 'same') return { drafts: [], unused, problem: 'nothing-understood' };

  const where = preds.length === 0 ? '' : ` where ${preds.join(' and ')}`;
  const text = `from ${schema.source}${where} return ${out.clause}`;
  try {
    typeProbe({ id: '', text, schemaId: schema.id, sender: '', sig: '' }, parseProbe(text), schema);
  } catch (e) {
    if (e instanceof ProbeError) return { drafts: [], unused, problem: 'nothing-understood' };
    throw e;
  }
  return { drafts: [{ text, intent: out.intent }], unused };
}
