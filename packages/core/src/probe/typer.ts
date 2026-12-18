// Type checker (technical-doc §5.2 with D-37). Protected logic P-2: an aggregate over a filtered set carries
// at least the filter's label (the implicit-flow rule). Decides from probe text and schema only (I-2).
import { assertNever, ProbeError } from '../errors';
import { join } from '../gate/labels';
import { lookupField } from '../gate/schema';
import type { FieldSpec, Label, Schema } from '../types/labels';
import type { OutputShape, Probe, TypedProbe } from '../types/probe';
import type { Ast, CmpOp, FieldRef, Group, Operand, Output, Pred } from './ast';
import { costBits, dictionary } from './cost';

type Declassifier = TypedProbe['declassifier'];

/** What the checker knows about one operand. `sort` decides which comparisons make sense. */
interface Info {
  label: Label;
  sort: 'num' | 'str' | 'opaque';
  dict: string | undefined; // dictionary of a dict-typed field
  lit: string | undefined; // value of a string literal
  text: string; // for refusal details: the field name or the literal as written
}

interface OutputType {
  label: Label;
  shape: OutputShape;
  declassifier: Declassifier;
}

const typeError = (detail: string) => new ProbeError('type-error', detail);

/**
 * Windows measure start times and first/last pick by start order (the evaluator sorts by `start_ms`), so both carry
 * the label of `start_ms` (SEC-03). Public by default; an owner override can raise it.
 */
const startLabel = (schema: Schema): Label => lookupField(schema, 'start_ms')?.label ?? 'public';

/** Labels a parsed probe against a schema, computes its output shape, declassifier and worst-case cost. */
export function typeProbe(probe: Probe, ast: Ast, schema: Schema): TypedProbe {
  if (probe.schemaId !== schema.id)
    throw typeError(`the probe is for schema ${probe.schemaId}, not ${schema.id}`);
  if (ast.source !== schema.source)
    throw typeError(`schema ${schema.id} describes ${schema.source}, not ${ast.source}`);
  const whereLabel = ast.where ? predLabel(schema, ast.where) : 'public';
  const groupLabel = ast.group ? checkGroup(schema, ast.group) : 'public';
  const out = typeOutput(schema, ast.output);
  // P-2: the result carries the filter's label, the grouping field's label and the output's own label.
  const resultLabel = join(whereLabel, groupLabel, out.label);
  const shape: OutputShape = ast.group
    ? { kind: 'grouped', by: ast.group.by.schemaName, groups: ast.group.values.length + 1, inner: out.shape }
    : out.shape;
  const cost = costBits(resultLabel, shape, out.declassifier, schema.dictionaries);
  return { probe, ast, resultLabel, shape, declassifier: out.declassifier, costBits: cost };
}

function fieldOf(schema: Schema, ref: FieldRef): FieldSpec {
  const spec = lookupField(schema, ref.schemaName);
  if (!spec) throw new ProbeError('unknown-field', `field "${ref.schemaName}" is not in schema ${schema.id}`);
  return spec;
}

function infoOf(schema: Schema, op: Operand): Info {
  if (op.kind === 'int')
    return { label: 'public', sort: 'num', dict: undefined, lit: undefined, text: String(op.value) };
  if (op.kind === 'str')
    return { label: 'public', sort: 'str', dict: undefined, lit: op.value, text: JSON.stringify(op.value) };
  const spec = fieldOf(schema, op);
  const text = `"${op.schemaName}"`;
  switch (spec.type.kind) {
    case 'int':
    case 'ms':
      return { label: spec.label, sort: 'num', dict: undefined, lit: undefined, text };
    case 'dict':
      return { label: spec.label, sort: 'str', dict: spec.type.dict, lit: undefined, text };
    case 'opaque':
      return { label: spec.label, sort: 'opaque', dict: undefined, lit: undefined, text };
    default:
      return assertNever(spec.type);
  }
}

function predLabel(schema: Schema, p: Pred): Label {
  switch (p.kind) {
    case 'and':
    case 'or':
      return join(...p.parts.map((q) => predLabel(schema, q)));
    case 'not':
      return predLabel(schema, p.inner);
    case 'window': // after/before(p, within n) carries L(p) and the label of the start times it measures
      return join(predLabel(schema, p.inner), startLabel(schema));
    case 'cmp':
      return cmpLabel(schema, p.op, p.left, p.right);
    case 'in': {
      const a = infoOf(schema, p.operand);
      for (const v of p.values) checkEq(schema, a, infoOf(schema, v));
      return a.label; // listed literals are public
    }
    default:
      return assertNever(p);
  }
}

function cmpLabel(schema: Schema, op: CmpOp, left: Operand, right: Operand): Label {
  const a = infoOf(schema, left);
  const b = infoOf(schema, right);
  if (op === '==' || op === '!=') checkEq(schema, a, b);
  else if (a.sort !== 'num' || b.sort !== 'num') {
    // Opaque values are compared for equality only (technical-doc §3.1); dictionary values are not ordered.
    throw typeError(`"${op}" needs two numbers; ${a.sort === 'num' ? b.text : a.text} is not a number`);
  }
  return join(a.label, b.label);
}

/** Equality: opaque matches anything; numbers match numbers; a literal against a dict field must be in it. */
function checkEq(schema: Schema, a: Info, b: Info): void {
  if (a.sort === 'opaque' || b.sort === 'opaque') return;
  if (a.sort !== b.sort) throw typeError(`cannot compare ${a.text} with ${b.text}`);
  for (const [f, l] of [
    [a, b],
    [b, a],
  ] as const) {
    if (
      f.dict !== undefined &&
      l.lit !== undefined &&
      !dictionary(schema.dictionaries, f.dict)?.includes(l.lit)
    ) {
      throw typeError(`${l.text} is not in dictionary ${f.dict}`);
    }
  }
}

/** group by f in [...]: f must be a dict field; each listed value a distinct dictionary entry. */
function checkGroup(schema: Schema, g: Group): Label {
  const spec = fieldOf(schema, g.by);
  if (spec.type.kind !== 'dict')
    throw typeError(`group by needs a dictionary field; "${g.by.schemaName}" is not one`);
  const dict = spec.type.dict;
  const seen = new Set<string>();
  for (const v of g.values) {
    if (v.kind !== 'str' || !dictionary(schema.dictionaries, dict)?.includes(v.value)) {
      throw typeError(`group value ${JSON.stringify(v.value)} is not in dictionary ${dict}`);
    }
    if (seen.has(v.value)) throw typeError(`group value ${JSON.stringify(v.value)} is listed twice`);
    seen.add(v.value);
  }
  return spec.label;
}

/** Legal aggregate/shape pairs (D-37 4); everything else is a type error. */
function typeOutput(schema: Schema, out: Output): OutputType {
  switch (out.kind) {
    case 'agg-buckets': {
      const shape: OutputShape = { kind: 'buckets', edges: [...out.edges] };
      if (out.agg.kind === 'count') return { label: 'public', shape, declassifier: 'bucketed-count' };
      if (out.agg.kind === 'exists') throw typeError('exists() is returned "as bool", not in buckets');
      const f = infoOf(schema, out.agg.field);
      if (f.sort !== 'num') throw typeError(`${out.agg.fn}() needs a number field; ${f.text} is not one`);
      return { label: f.label, shape, declassifier: 'none' };
    }
    case 'agg-bool':
      if (out.agg.kind !== 'exists') throw typeError('only exists() is returned "as bool"');
      return { label: 'public', shape: { kind: 'bool' }, declassifier: 'exists' };
    case 'same': {
      const a = infoOf(schema, out.a.field);
      const b = infoOf(schema, out.b.field);
      checkEq(schema, a, b);
      return { label: join(a.label, b.label, startLabel(schema)), shape: { kind: 'bool' }, declassifier: 'same' };
    }
    case 'pick-dict': {
      if (!dictionary(schema.dictionaries, out.dict))
        throw typeError(`schema ${schema.id} has no dictionary ${out.dict}`);
      const f = infoOf(schema, out.picked.field);
      if (f.sort === 'num') throw typeError(`${f.text} is a number; only text fields map to a dictionary`);
      return { label: join(f.label, startLabel(schema)), shape: { kind: 'dict', dict: out.dict }, declassifier: 'none' };
    }
    default:
      return assertNever(out);
  }
}
