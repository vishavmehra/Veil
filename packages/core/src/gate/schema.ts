// Schema field lookup shared by the typer (labels) and the evaluator (record keys). Decision D-37.
import type { FieldSpec, Label, Schema } from '../types/labels';

/**
 * Resolve a schema field name. An exact entry wins; otherwise a wildcard entry for the parent
 * path (e.g. "header.*" for "header.cookie") applies. Unknown names return undefined, which the
 * typer turns into the `unknown-field` refusal (fail closed).
 */
export function lookupField(schema: Schema, name: string): FieldSpec | undefined {
  const exact = schema.fields.find((f) => f.name === name);
  if (exact) return exact;
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return undefined;
  const wild = schema.fields.find((f) => f.name === `${name.slice(0, dot)}.*`);
  return wild ? { ...wild, name } : undefined;
}

/**
 * The schema in force for a ticket (D-28): the owner's label overrides replace the labels of the named
 * fields. A name matched only by a wildcard gets its own entry. An override never creates a field: a name
 * the schema does not know stays unknown (fail closed). Whether an override may lower a label is the
 * policy's rule, not this function's.
 */
export function withOverrides(schema: Schema, overrides: Readonly<Record<string, Label>>): Schema {
  let fields = schema.fields;
  for (const [name, label] of Object.entries(overrides)) {
    const spec = lookupField({ ...schema, fields }, name);
    if (spec) fields = [...fields.filter((f) => f.name !== name), { ...spec, label }];
  }
  return { ...schema, fields };
}
