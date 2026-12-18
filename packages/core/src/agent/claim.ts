// English to a question through a model (roadmap §2.2 #11, the model route of D-87). This file is the whole list of what a
// model is told: the person's sentence, cleaned and cut, and what the schema itself holds (field names, labels, approved
// words). There is no argument through which a record, a cell or a file could enter, so none can reach a model (I-6).
// The reply is only text for the normal parser, typer and gate to read; it is never trusted and never sent for the person.
import { CLAIM_ENGLISH_MAX_CHARS } from '../config';
import type { FieldSpec, Label, Schema } from '../types/labels';

/** One schema field as a model sees it: how a probe writes it, its label, and its type. */
export interface ClaimField {
  written: string;
  label: Label;
  type: FieldSpec['type']['kind'];
  /** The dictionary a `dict` field draws from; its entries are in `ClaimInput.dictionaries`. */
  dict?: string;
}

/** Everything a model is given when it drafts a question from English. */
export interface ClaimInput {
  english: string;
  schemaId: string;
  source: Schema['source'];
  fields: ClaimField[];
  dictionaries: Record<string, string[]>;
}

/** The person's sentence as one line of at most CLAIM_ENGLISH_MAX_CHARS characters, with no control characters. */
export function cleanEnglish(text: string): string {
  const plain = Array.from(text, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('');
  return plain
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CLAIM_ENGLISH_MAX_CHARS)
    .trim();
}

/** `header.cookie` is written `header("cookie")`; `header.*` is `header("<name>")`; a plain name is itself. */
function written(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return name;
  const arg = name.slice(dot + 1);
  return `${name.slice(0, dot)}(${JSON.stringify(arg === '*' ? '<name>' : arg)})`;
}

export function buildClaimInput(english: string, schema: Schema): ClaimInput {
  return {
    english: cleanEnglish(english),
    schemaId: schema.id,
    source: schema.source,
    fields: schema.fields.map((f) => ({
      written: written(f.name),
      label: f.label,
      type: f.type.kind,
      ...(f.type.kind === 'dict' ? { dict: f.type.dict } : {}),
    })),
    dictionaries: Object.fromEntries(Object.entries(schema.dictionaries).map(([k, v]) => [k, [...v]])),
  };
}
