// Least disclosure (roadmap §2.2 #11): among forms of one question, which releases the least? Every candidate is priced
// by the gate's own typer, cost formula and release rule (called here, not copied), so this file can never disagree with
// the gate about a price. It proposes other texts; it never edits the human's, and it never sends anything.
// Inputs are probe text and a schema: no file, no record, no clock (I-1, I-2, P-8).
import { ProbeError } from '../errors';
import { releaseRule } from '../gate/decide';
import type { Ast } from '../probe/ast';
import { countOutputs } from '../probe/cost';
import { lex, type Token } from '../probe/lexer';
import { parseProbe } from '../probe/parser';
import { typeProbe } from '../probe/typer';
import type { Label, Schema } from '../types/labels';

// CONFIG-GAP: config-thresholds.md has no entry for how many "asks for less" forms the panel lists. Three keeps the
// list readable; the ranking, not the number, is what matters.
const LESS_SHOWN = 3;

/** One form of a question that the gate would release, with what it costs and how much it can say. */
export interface DisclosureOption {
  text: string;
  /** Bits the ledger would charge for it (0 for a Public result). */
  costBits: number;
  /** How many different answers the form allows. */
  outputs: number;
  label: Label;
}

/** The gate's view of `text`, or undefined when it does not parse, does not type, or would be refused. */
export function assess(text: string, schema: Schema): DisclosureOption | undefined {
  try {
    const probe = { id: '', text, schemaId: schema.id, sender: '', sig: '' };
    const typed = typeProbe(probe, parseProbe(text), schema);
    const decision = releaseRule(typed);
    if (decision.kind === 'refuse') return undefined;
    return {
      text,
      costBits: decision.costBits,
      outputs: countOutputs(typed.shape, schema.dictionaries),
      label: typed.resultLabel,
    };
  } catch (e) {
    if (e instanceof ProbeError) return undefined;
    throw e;
  }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Fewest bits first, then fewest possible answers, then the shorter text (a stable, total order). */
export function rankByDisclosure(options: readonly DisclosureOption[]): DisclosureOption[] {
  return [...options].sort(
    (a, b) =>
      a.costBits - b.costBits || a.outputs - b.outputs || a.text.length - b.text.length || compare(a.text, b.text),
  );
}

/** Of several forms of one question, the one that releases the least; forms the gate would refuse are skipped. */
export function chooseLeast(texts: readonly string[], schema: Schema): DisclosureOption | undefined {
  const options: DisclosureOption[] = [];
  for (const text of texts) {
    const option = assess(text, schema);
    if (option !== undefined) options.push(option);
  }
  return rankByDisclosure(options)[0];
}

function tokensAndAst(text: string): { tokens: Token[]; ast: Ast } | undefined {
  try {
    return { tokens: lex(text), ast: parseProbe(text) };
  } catch (e) {
    if (e instanceof ProbeError) return undefined;
    throw e;
  }
}

/**
 * Other forms of the same question that say less: `exists()` for a count, and every shorter edge list (the first edge
 * stays, so the lowest bucket keeps its meaning). Only the `return` clause changes; the question part is copied as
 * written. Candidates are not yet checked: pass them through `assess`.
 */
export function variantTexts(text: string): string[] {
  const parsed = tokensAndAst(text);
  if (parsed === undefined) return [];
  const { tokens, ast } = parsed;
  const output = ast.output;
  if (output.kind !== 'agg-buckets') return [];
  const ret = tokens.find((t) => t.kind === 'kw' && t.value === 'return');
  const open = tokens.findLast((t) => t.kind === 'punct' && t.value === '[');
  if (ret === undefined || open === undefined) return [];

  const out: string[] = [];
  if (output.agg.kind === 'count') out.push(`${text.slice(0, ret.pos)}return exists() as bool`);
  const [first, ...rest] = output.edges;
  if (first === undefined) return out;
  // Every proper, non-empty subset of the edges after the first: at least two buckets, fewer than now.
  for (let mask = 1; mask < 2 ** rest.length - 1; mask++) {
    const kept = [first, ...rest.filter((_, i) => (mask >> i) & 1)];
    out.push(`${text.slice(0, open.pos)}[${kept.join(', ')}]`);
  }
  return out;
}

/**
 * Forms of `text` that cost strictly fewer bits, cheapest first, one per (price, number of answers) so the list stays
 * short. Empty when `text` is free, would be refused, or cannot be made smaller: a Public answer is not charged, so
 * there is nothing to save.
 */
export function lessDisclosing(text: string, schema: Schema, limit = LESS_SHOWN): DisclosureOption[] {
  const base = assess(text, schema);
  if (base === undefined) return [];
  const options: DisclosureOption[] = [];
  for (const v of variantTexts(text)) {
    const o = assess(v, schema);
    if (o !== undefined && o.costBits < base.costBits) options.push(o);
  }
  const seen = new Set<string>();
  const shown: DisclosureOption[] = [];
  for (const o of rankByDisclosure(options)) {
    const key = `${o.costBits}/${o.outputs}`;
    if (seen.has(key)) continue;
    seen.add(key);
    shown.push(o);
    if (shown.length === limit) break;
  }
  return shown;
}

/**
 * The asker's check of a least-disclosure request (design-doc §8.2; owner approval 2026-12-18): the data owner asks that
 * `suggested` be sent instead of `original`. It is kept only if it is one of the forms `variantTexts` makes of `original`
 * (so only the return clause differs, and the owner cannot put any other text in front of the asker), the gate would
 * release it, and it costs no more bits than `original`, all under `schema`, the receiver's own copy. Undefined: drop it.
 */
export function acceptRequestedForm(original: string, suggested: string, schema: Schema): DisclosureOption | undefined {
  if (!variantTexts(original).includes(suggested)) return undefined;
  const base = assess(original, schema);
  const form = assess(suggested, schema);
  return base !== undefined && form !== undefined && form.costBits <= base.costBits ? form : undefined;
}
