// "Try on a synthetic file" (p2-synthetic-twin): run a question on a made-up file and say what it would answer there.
// The file is built from the schema and a seed alone (`generateTwin`), so it holds nothing of the customer's and the run
// needs no one's permission. It uses the engine's own steps unchanged: the gate's parse, type and release rule (`derive`),
// then the evaluator with its output-shape check (`evaluateRows`, P-7).
//
// It cannot be mistaken for a real answer, and by construction it cannot become one: it takes no `invoke`, ticket scope or
// partner, imports nothing that could call a resolver, and its result has its own type, `TwinRun`, with `synthetic: true`
// and none of what a real answer carries (`probeId`, `costBits`, `tick`, `fileHash`). So it never reaches the ledger, the
// transcript or the answers list. Pure and synchronous; `test/ui/twin.test.ts` pins all of this.
import { fieldNamesOf, generateTwin } from '@veil/core';
import type { AnswerValue, RefusalRule } from '@veil/core';
import { derive } from './derive';
import { evaluateRows } from './engine.kernel';
import { formatAnswer } from './format';

/** What the question answers on the synthetic file. Not an `AnswerItem`: it has no id, cost, tick or file hash. */
export interface TwinAnswer {
  readonly synthetic: true;
  readonly kind: 'answer';
  /** Which synthetic file: the same seed gives the same file and so the same answer. */
  readonly seed: number;
  readonly records: number;
  readonly value: AnswerValue;
  /** The answer in words, from its declared shape, as a real answer is shown. */
  readonly line: string;
}

export type TwinRun =
  | TwinAnswer
  // The gate would not release this question (decided from its text and the kind of file alone). Nothing was run.
  | { readonly synthetic: true; readonly kind: 'refused'; readonly rule: RefusalRule; readonly detail: string }
  // The evaluator stopped. No reason is given, as for a real file (D-30).
  | { readonly synthetic: true; readonly kind: 'failed' };

/** Run `text` on the synthetic file for `seed`. Never throws, never sends anything. */
export function runOnTwin(text: string, schemaId: string, seed: number): TwinRun {
  const d = derive(text, schemaId);
  if (!d.ok) return { synthetic: true, kind: 'refused', rule: d.rule, detail: d.detail };
  if (d.decision.kind === 'refuse') return { synthetic: true, kind: 'refused', rule: d.decision.rule, detail: d.decision.detail };
  try {
    const twin = generateTwin(d.schema, { seed, names: fieldNamesOf(d.typed.ast) });
    const value = evaluateRows(d.typed, twin.rows, d.schema);
    return {
      synthetic: true,
      kind: 'answer',
      seed: twin.seed,
      records: twin.rows.length,
      value,
      line: formatAnswer(d.typed.shape, value, d.schema.dictionaries),
    };
  } catch {
    return { synthetic: true, kind: 'failed' };
  }
}
