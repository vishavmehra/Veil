// technical-doc §5.13 and content.md §2.3: probe packs. A pack is data: causes, probes, and per cause the answers
// that are consistent with it. Nothing here touches file content (I-1, I-6).
import { DEFAULT_TICKET_BUDGET_BITS } from '../config';
import { DESK_SCHEMA_IDS } from '../schemas/desk';
import type { AnswerValue } from '../types/answer';

/**
 * The kinds of file a bundled pack exists for: the request-log demo pack (`har/1`) and one pack per support desk. The agent
 * asks the pack that matches the schema of the ticket's file; for any other schema it has no question list.
 */
export const PACK_SCHEMA_IDS: readonly string[] = ['har/1', ...DESK_SCHEMA_IDS];

export interface PackCause {
  id: string; // cz.*
  title: string;
  explain?: string; // plain language, no claim of certainty
  fix?: string;
  /** Per probe id: every answer consistent with this cause (technical-doc §5.13). */
  expect: Record<string, AnswerValue[]>;
}

export interface PackProbe {
  id: string; // pb.*
  text: string; // probe source, sent through the normal gate
  label: 'public' | 'secret';
  costBits: number; // worst-case bits as the type checker computes them; 0 for public
}

export interface Pack {
  id: string; // pk.*/version
  product: string;
  schema: string;
  symptom: string;
  causes: PackCause[];
  probes: PackProbe[];
}

/** One released answer. Probe text comes from the pack, never from a file (technical-doc §7.4). */
export interface GatedAnswer {
  probeId: string;
  probeText: string;
  answer: AnswerValue;
}

/** The only thing a model provider may receive about a run. No string field is sourced from a file. */
export type GatedHistory = readonly GatedAnswer[];

export type PackErrorCode =
  | 'malformed'
  | 'duplicate-id'
  | 'bad-cost'
  | 'missing-expect'
  | 'unknown-probe'
  | 'bad-answer'
  | 'pair-unseparated'
  | 'secret-cost-over-budget';

export interface PackError {
  code: PackErrorCode;
  detail: string;
}

export function sameAnswer(a: AnswerValue, b: AnswerValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
  }
  return a === b;
}

/** True when `answer` is consistent with `cause` for `probeId`. No entry means the pack says nothing: consistent. */
export function consistent(cause: PackCause, probeId: string, answer: AnswerValue): boolean {
  if (!Object.hasOwn(cause.expect, probeId)) return true;
  return (cause.expect[probeId] ?? []).some((a) => sameAnswer(a, answer));
}

/** True when no answer is consistent with both causes, so one answer to `probeId` always rules one of them out. */
export function separates(a: PackCause, b: PackCause, probeId: string): boolean {
  const xs = a.expect[probeId];
  const ys = b.expect[probeId];
  if (xs === undefined || ys === undefined) return false;
  return !xs.some((x) => ys.some((y) => sameAnswer(x, y)));
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isAnswer = (v: unknown): v is AnswerValue =>
  typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isInteger(v)) ||
  (Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isInteger(x)));

function parseShape(raw: unknown, errors: PackError[]): Pack | undefined {
  const bad = (detail: string): undefined => (errors.push({ code: 'malformed', detail }), undefined);
  if (!isObject(raw)) return bad('pack is not an object');
  const { id, product, schema, symptom, causes, probes } = raw;
  if (typeof id !== 'string' || typeof product !== 'string' || typeof schema !== 'string' || typeof symptom !== 'string') {
    return bad('id, product, schema and symptom must be strings');
  }
  if (!Array.isArray(causes) || causes.length === 0) return bad('causes must be a non-empty array');
  if (!Array.isArray(probes) || probes.length === 0) return bad('probes must be a non-empty array');
  for (const c of causes) {
    const ok = isObject(c) && typeof c['id'] === 'string' && typeof c['title'] === 'string' && isObject(c['expect']);
    if (!ok) return bad('every cause needs a string id, a string title and an expect object');
  }
  for (const p of probes) {
    const ok =
      isObject(p) &&
      typeof p['id'] === 'string' &&
      typeof p['text'] === 'string' &&
      p['text'] !== '' &&
      (p['label'] === 'public' || p['label'] === 'secret') &&
      typeof p['costBits'] === 'number';
    if (!ok) return bad('every probe needs id, non-empty text, label public|secret and numeric costBits');
  }
  return raw as unknown as Pack; // shape checked above; answer values are checked by validatePack
}

/**
 * Checks the rules of content.md §2.3 that need no gate: complete `expect`, labelled costs, every pair of causes
 * separated by some probe, and the Secret-touching total under the default ticket budget. The rule that a stated
 * cost equals what the type checker computes needs the typer and lives in a test over the shipped packs.
 */
export function validatePack(raw: unknown): { ok: true; pack: Pack } | { ok: false; errors: PackError[] } {
  const errors: PackError[] = [];
  const pack = parseShape(raw, errors);
  if (pack === undefined) return { ok: false, errors };

  for (const [kind, ids] of [
    ['cause', pack.causes.map((c) => c.id)],
    ['probe', pack.probes.map((p) => p.id)],
  ] as const) {
    if (new Set(ids).size !== ids.length) errors.push({ code: 'duplicate-id', detail: `duplicate ${kind} id` });
  }

  let secretBits = 0;
  for (const p of pack.probes) {
    if (!Number.isFinite(p.costBits) || p.costBits < 0 || (p.label === 'public' && p.costBits !== 0)) {
      errors.push({ code: 'bad-cost', detail: `${p.id}: ${p.label} probe with cost ${p.costBits}` });
    }
    if (p.label === 'secret') secretBits += p.costBits;
  }
  if (secretBits >= DEFAULT_TICKET_BUDGET_BITS) {
    errors.push({ code: 'secret-cost-over-budget', detail: `secret probes cost ${secretBits} bits in total` });
  }

  const probeIds = new Set(pack.probes.map((p) => p.id));
  for (const c of pack.causes) {
    for (const [probeId, answers] of Object.entries(c.expect)) {
      if (!probeIds.has(probeId)) errors.push({ code: 'unknown-probe', detail: `${c.id} lists ${probeId}` });
      if (!Array.isArray(answers) || answers.length === 0 || !answers.every(isAnswer)) {
        errors.push({ code: 'bad-answer', detail: `${c.id} / ${probeId}: needs a non-empty list of answers` });
      }
    }
    for (const p of pack.probes) {
      if (!Object.hasOwn(c.expect, p.id)) errors.push({ code: 'missing-expect', detail: `${c.id} has no entry for ${p.id}` });
    }
  }
  if (errors.some((e) => e.code === 'bad-answer' || e.code === 'missing-expect' || e.code === 'malformed')) {
    return { ok: false, errors }; // separation below reads expect, so only run it on well-formed data
  }

  pack.causes.forEach((a, i) => {
    for (const b of pack.causes.slice(i + 1)) {
      if (!pack.probes.some((p) => separates(a, b, p.id))) {
        errors.push({ code: 'pair-unseparated', detail: `${a.id} and ${b.id}: no probe tells them apart` });
      }
    }
  });
  return errors.length === 0 ? { ok: true, pack } : { ok: false, errors };
}
