// P2 other support desks: the non-interference property (P-2, AT-05) over the three new schemas. The contract suite in
// `test/contracts/` is written against `HAR_SCHEMA` and is protected, so this is a separate file, not an edit to it. The
// claim is the same: if two exports agree on every Public field, any probe the typer labels Public answers the same on
// both. The twins here differ ONLY in Secret and Sealed values; a hidden field is present in both or in neither.
//
// Everything is derived from the schema, so a label change in a schema changes what is generated. A failure means the
// typer under-labelled a probe (the implicit flow through `where` or `group by` was dropped) or the evaluator read a
// field the typer did not account for.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ProbeError } from '../../packages/core/src/errors';
import { lookupField } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { FRESHDESK_TICKETS_SCHEMA, SERVICENOW_INCIDENTS_SCHEMA, ZENDESK_TICKETS_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';
import type { TypedProbe } from '../../packages/core/src/types/probe';

const PAIRS = 300;
const PROBES = 120;
const q = (s: string): string => JSON.stringify(s);
const wrap = (p: string): string => `(${p})`;
const POOL = ['tok-a', 'tok-b', 'tok-c'];

/** Concrete field names of a schema: a wildcard family contributes one example name, as a probe would write it. */
function concrete(schema: Schema): { name: string; label: string; kind: string; dict?: string; max?: number }[] {
  return schema.fields.map((f) => ({
    name: f.name.endsWith('.*') ? `${f.name.slice(0, -1)}field_7` : f.name,
    label: f.label,
    kind: f.type.kind,
    ...(f.type.kind === 'dict' ? { dict: f.type.dict } : {}),
    ...(f.type.kind === 'int' ? { max: f.type.max } : {}),
  }));
}

function generators(schema: Schema) {
  const fields = concrete(schema);
  const dicts = fields.filter((f) => f.kind === 'dict' && f.dict !== undefined);
  const ints = fields.filter((f) => f.kind === 'int');
  const hidden = fields.filter((f) => f.label !== 'public');
  const values = (d: string): string[] => schema.dictionaries[d] ?? [];

  const dictLeaf = fc.constantFrom(...dicts).chain((f) =>
    fc.oneof(
      fc.tuple(fc.constantFrom('==', '!='), fc.constantFrom(...values(f.dict ?? ''))).map(([op, v]) => `${f.name} ${op} ${q(v)}`),
      fc
        .uniqueArray(fc.constantFrom(...values(f.dict ?? '')), { minLength: 1, maxLength: 3 })
        .map((vs) => `${f.name} in [${vs.map(q).join(', ')}]`),
    ),
  );
  const intLeaf = fc.tuple(fc.constantFrom(...ints), fc.constantFrom('==', '!='), fc.constantFrom(0, 1)).map(([f, op, n]) => `${f.name} ${op} ${n}`);
  const hiddenLeaf = fc.constantFrom(...hidden).chain((f) =>
    fc.oneof(
      fc.tuple(fc.constantFrom('==', '!='), fc.constantFrom(...POOL)).map(([op, v]) => `${f.name} ${op} ${q(v)}`),
      fc.tuple(fc.constantFrom('==', '!='), fc.constantFrom(...hidden)).map(([op, g]) => `${f.name} ${op} ${g.name}`),
    ),
  );
  const leaf = fc.oneof({ weight: 3, arbitrary: dictLeaf }, { weight: 2, arbitrary: intLeaf }, { weight: 3, arbitrary: hiddenLeaf });
  let pred: fc.Arbitrary<string> = leaf;
  for (let i = 0; i < 2; i++) {
    const inner = pred;
    pred = fc.oneof(
      { weight: 3, arbitrary: leaf },
      { weight: 1, arbitrary: fc.array(inner, { minLength: 2, maxLength: 3 }).map((ps) => ps.map(wrap).join(' and ')) },
      { weight: 1, arbitrary: fc.array(inner, { minLength: 2, maxLength: 3 }).map((ps) => ps.map(wrap).join(' or ')) },
      { weight: 1, arbitrary: inner.map((p) => `not ${wrap(p)}`) },
    );
  }

  const edges = fc
    .uniqueArray(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 6 })
    .map((es) => `[${[...es].sort((a, b) => a - b).join(', ')}]`);
  const pickOf = fc.constantFrom('first', 'last');
  const anyField = fc.constantFrom(...fields.map((f) => f.name));
  const dictName = (name: string): string => fields.find((f) => f.name === name)?.dict ?? Object.keys(schema.dictionaries)[0] ?? '';
  const output = fc.oneof(
    { weight: 3, arbitrary: edges.map((e) => `count() in buckets ${e}`) },
    { weight: 2, arbitrary: fc.constant('exists() as bool') },
    { weight: 2, arbitrary: fc.tuple(pickOf, anyField, pickOf, anyField).map(([p1, a, p2, b]) => `same(${p1}.${a}, ${p2}.${b}) as bool`) },
    { weight: 2, arbitrary: fc.tuple(pickOf, anyField).map(([p, f]) => `${p}.${f} as dict(${dictName(f)})`) },
  );
  const groupBy = fc.constantFrom(...dicts).chain((f) =>
    fc.uniqueArray(fc.constantFrom(...values(f.dict ?? '')), { minLength: 1, maxLength: 3 }).map((vs) => `group by ${f.name} in [${vs.map(q).join(', ')}]`),
  );

  const probeText = fc
    .tuple(fc.option(pred, { nil: undefined }), fc.option(groupBy, { nil: undefined }), output)
    .map(([w, g, o]) => ['from lines', w === undefined ? '' : `where ${w}`, g ?? '', `return ${o}`].filter((s) => s !== '').join(' '));

  // A hidden value is a different string in the twin; a Public value is shared. Null stays null in both.
  const row = fc.record(
    Object.fromEntries(
      fields.map((f) => {
        if (f.label === 'public' && f.kind === 'dict') return [f.name, fc.constantFrom(...values(f.dict ?? ''))];
        if (f.label === 'public') return [f.name, fc.integer({ min: 0, max: f.max ?? 1 })];
        return [f.name, fc.option(fc.constantFrom(...POOL), { nil: null })];
      }),
    ),
  ) as fc.Arbitrary<RecordRow>;
  const twinFiles = fc.array(row, { minLength: 0, maxLength: 12 }).map((a) => ({
    a,
    b: a.map((r) => {
      const out: RecordRow = {};
      for (const [k, v] of Object.entries(r)) {
        const label = lookupField(schema, k)?.label;
        out[k] = label === 'public' || v === null ? v : `other-${String(v)}`;
      }
      return out;
    }),
  }));
  return { probeText, twinFiles, hiddenNames: hidden.map((f) => f.name) };
}

function tryType(schema: Schema, text: string): TypedProbe | undefined {
  try {
    return typeProbe({ id: 'p', text, schemaId: schema.id, sender: 's', sig: '' }, parseProbe(text), schema);
  } catch (e) {
    if (e instanceof ProbeError) return undefined;
    throw e;
  }
}

const SCHEMAS_UNDER_TEST = [ZENDESK_TICKETS_SCHEMA, FRESHDESK_TICKETS_SCHEMA, SERVICENOW_INCIDENTS_SCHEMA];

// Probes are drawn once per schema, before the tests run, as the contract suite does; every probe is then run on every pair.
const DRAWN = new Map<string, { publicProbes: TypedProbe[]; hiddenProbes: TypedProbe[] }>();
for (const schema of SCHEMAS_UNDER_TEST) {
  const texts = await fc.sample(generators(schema).probeText, { numRuns: PROBES * 8 });
  const typed = texts.map((t) => tryType(schema, t)).filter((t): t is TypedProbe => t !== undefined);
  DRAWN.set(schema.id, {
    publicProbes: typed.filter((t) => t.resultLabel === 'public').slice(0, PROBES),
    hiddenProbes: typed.filter((t) => t.resultLabel !== 'public'),
  });
}

describe.each(SCHEMAS_UNDER_TEST)('non-interference over $id', (schema) => {
  const { twinFiles, hiddenNames } = generators(schema);
  const { publicProbes, hiddenProbes } = DRAWN.get(schema.id) ?? { publicProbes: [], hiddenProbes: [] };
  const answer = (t: TypedProbe, rows: RecordRow[]) => evaluate(t, rows, schema);

  it('writes Secret and Sealed values only into fields the schema does not label Public', () => {
    expect(hiddenNames.length).toBeGreaterThan(0);
    for (const name of hiddenNames) expect(lookupField(schema, name)?.label, name).not.toBe('public');
  });

  it('draws enough probes of each kind for the property not to be vacuous', () => {
    expect(publicProbes.length).toBeGreaterThanOrEqual(40);
    expect(hiddenProbes.length).toBeGreaterThanOrEqual(40); // conditions and outputs over a hidden field are drawn, and typed Secret
    const outputs = new Set(publicProbes.map((t) => t.ast.output.kind));
    expect(outputs.has('agg-buckets')).toBe(true);
    expect(outputs.has('agg-bool')).toBe(true);
    expect(publicProbes.some((t) => t.ast.where !== undefined)).toBe(true);
  });

  it('answers a Public probe identically on exports that differ only in Secret and Sealed values', async () => {
    await fc.assert(
      fc.property(twinFiles, ({ a, b }) => {
        for (const t of publicProbes) expect(answer(t, b), t.probe.text).toEqual(answer(t, a));
      }),
      { numRuns: PAIRS },
    );
  }, 120_000);

  it('is not vacuous: some probe the typer calls Secret or Sealed does answer differently on a twin pair', async () => {
    let differed = 0;
    await fc.assert(
      fc.property(twinFiles, ({ a, b }) => {
        for (const t of hiddenProbes) {
          try {
            if (JSON.stringify(answer(t, a)) !== JSON.stringify(answer(t, b))) differed++;
          } catch (e) {
            if (!(e instanceof ProbeError)) throw e;
          }
        }
      }),
      { numRuns: PAIRS },
    );
    expect(differed).toBeGreaterThan(0);
  }, 120_000);
});
