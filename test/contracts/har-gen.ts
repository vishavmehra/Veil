// Generators for the contract tests: well-typed probes over the HAR schema and pairs of files that differ only in
// Secret and Sealed values. Everything is derived from `HAR_SCHEMA`; nothing here is a copy of its labels, except
// the list of field names the generators write, which `hiddenFieldsAreNotPublic` checks against the schema.
import * as fc from 'fast-check';
import { ProbeError } from '../../packages/core/src/errors';
import { lookupField } from '../../packages/core/src/gate/schema';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { HAR_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow } from '../../packages/core/src/types/labels';
import type { Probe, TypedProbe } from '../../packages/core/src/types/probe';

export { HAR_SCHEMA };

export const SENDER = 'org-vendor';

export function probeOf(text: string, id = 'p-0', sig = 'sig'): Probe {
  return { id, text, schemaId: HAR_SCHEMA.id, sender: SENDER, sig };
}

/** Parse and type a probe against the HAR schema; `undefined` when the gate would refuse it before the release rule. */
export function tryType(text: string, id = 'p-0'): TypedProbe | undefined {
  try {
    return typeProbe(probeOf(text, id), parseProbe(text), HAR_SCHEMA);
  } catch (e) {
    if (e instanceof ProbeError) return undefined;
    throw e;
  }
}

// ---- probes --------------------------------------------------------------------------------------------

const dict = (name: string): string[] => HAR_SCHEMA.dictionaries[name] ?? [];
const q = (s: string): string => JSON.stringify(s);

const NUM = [
  'status',
  'start_ms',
  'duration_ms',
  'req_bytes',
  'res_bytes',
  'has_header("authorization")',
  'has_header("cookie")',
  'has_header("x-id")',
] as const;
const DICT_FIELDS = [
  ['method', 'methods'],
  ['kind', 'kinds'],
  ['endpoint', 'endpoints'],
  ['host', 'hosts'],
  ['error_code', 'error_codes'],
] as const;
const SECRET = ['header("authorization")', 'header("cookie")', 'header("set-cookie")', 'req_body', 'res_body'] as const;
const SEALED = ['header("x-id")', 'header("x-session")', 'query("email")', 'query("id")'] as const;
const OPAQUE = [...SECRET, ...SEALED];
const POOL = ['tok-a', 'tok-b', 'tok-c', 'a@b.c'];

const cmpOp = fc.constantFrom('==', '!=', '<', '<=', '>', '>=');
const eqOp = fc.constantFrom('==', '!=');
const intLit = fc.constantFrom(0, 1, 200, 401, 404, 500, 1000, 2000);

const numLeaf = fc
  .tuple(fc.constantFrom(...NUM), cmpOp, fc.oneof(intLit.map(String), fc.constantFrom(...NUM)))
  .map(([a, op, b]) => `${a} ${op} ${b}`);

const dictLeaf = fc.constantFrom(...DICT_FIELDS).chain(([f, d]) =>
  fc.oneof(
    fc.tuple(eqOp, fc.constantFrom(...dict(d))).map(([op, v]) => `${f} ${op} ${q(v)}`),
    fc
      .uniqueArray(fc.constantFrom(...dict(d)), { minLength: 1, maxLength: 3 })
      .map((vs) => `${f} in [${vs.map(q).join(', ')}]`),
  ),
);

const opaqueLeaf = fc.constantFrom(...OPAQUE).chain((f) =>
  fc.oneof(
    fc.tuple(eqOp, fc.constantFrom(...POOL)).map(([op, v]) => `${f} ${op} ${q(v)}`),
    fc.tuple(eqOp, fc.constantFrom(...OPAQUE)).map(([op, g]) => `${f} ${op} ${g}`),
    fc.uniqueArray(fc.constantFrom(...POOL), { minLength: 1, maxLength: 3 }).map((vs) => `${f} in [${vs.map(q).join(', ')}]`),
  ),
);

const leaf = fc.oneof(
  { weight: 3, arbitrary: numLeaf },
  { weight: 3, arbitrary: dictLeaf },
  { weight: 3, arbitrary: opaqueLeaf },
);

const wrap = (p: string): string => `(${p})`;

/** Two levels of and / or / not / after / before over the leaves. Composite parts are parenthesised. */
function predicate(levels: number): fc.Arbitrary<string> {
  let arb: fc.Arbitrary<string> = leaf;
  for (let i = 0; i < levels; i++) {
    const inner = arb;
    arb = fc.oneof(
      { weight: 3, arbitrary: leaf },
      { weight: 1, arbitrary: fc.array(inner, { minLength: 2, maxLength: 3 }).map((ps) => ps.map(wrap).join(' and ')) },
      { weight: 1, arbitrary: fc.array(inner, { minLength: 2, maxLength: 3 }).map((ps) => ps.map(wrap).join(' or ')) },
      { weight: 1, arbitrary: inner.map((p) => `not ${wrap(p)}`) },
      {
        weight: 2,
        arbitrary: fc
          .tuple(fc.constantFrom('after', 'before'), inner, fc.constantFrom(0, 1, 100, 1000, 5000))
          .map(([dir, p, n]) => `${dir}(${p}, within ${n} ms)`),
      },
    );
  }
  return arb;
}

const edges = fc
  .uniqueArray(fc.integer({ min: 0, max: 3000 }), { minLength: 1, maxLength: 8 })
  .map((es) => `[${[...es].sort((a, b) => a - b).join(', ')}]`);

const pickOf = fc.constantFrom('first', 'last');

const sameOf = fc
  .constantFrom<readonly string[]>(NUM, DICT_FIELDS.map(([f]) => f), SECRET, SEALED, OPAQUE)
  .chain((family) => fc.tuple(pickOf, fc.constantFrom(...family), pickOf, fc.constantFrom(...family)))
  .map(([p1, f1, p2, f2]) => `same(${p1}.${f1}, ${p2}.${f2}) as bool`);

// A dict field is picked "as dict(<its own dictionary>)". Naming another dictionary is accepted by the typer but can
// overflow the shape at run time (reported separately); an opaque field has no dictionary, so any name will do.
const dictPick = fc.oneof(
  fc.tuple(pickOf, fc.constantFrom(...DICT_FIELDS)).map(([p, [f, d]]) => `${p}.${f} as dict(${d})`),
  fc
    .tuple(pickOf, fc.constantFrom(...OPAQUE), fc.constantFrom(...DICT_FIELDS.map(([, d]) => d)))
    .map(([p, f, d]) => `${p}.${f} as dict(${d})`),
);

const output = fc.oneof(
  { weight: 3, arbitrary: edges.map((e) => `count() in buckets ${e}`) },
  { weight: 2, arbitrary: fc.constant('exists() as bool') },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.constantFrom('min', 'max', 'p50', 'p95'), fc.constantFrom(...NUM), edges)
      .map(([fn, f, e]) => `${fn}(${f}) in buckets ${e}`),
  },
  { weight: 3, arbitrary: sameOf },
  { weight: 2, arbitrary: dictPick },
);

const group = fc.constantFrom(...DICT_FIELDS).chain(([f, d]) =>
  fc
    .uniqueArray(fc.constantFrom(...dict(d)), { minLength: 1, maxLength: Math.min(7, dict(d).length) })
    .map((vs) => `group by ${f} in [${vs.map(q).join(', ')}]`),
);

/** Probe text over the HAR schema. Mostly well typed; `tryType` drops the few the gate refuses. */
export const probeText: fc.Arbitrary<string> = fc
  .tuple(fc.option(predicate(2), { nil: undefined, freq: 4 }), fc.option(group, { nil: undefined, freq: 5 }), output)
  .map(([where, g, out]) =>
    ['from requests', where === undefined ? '' : `where ${where}`, g ?? '', `return ${out}`].filter(Boolean).join(' '),
  );

/** Well-typed probes, with their labels as the typer assigns them. */
export const typedProbe: fc.Arbitrary<TypedProbe> = probeText
  .map((t) => tryType(t))
  .filter((t): t is TypedProbe => t !== undefined);

// ---- files ---------------------------------------------------------------------------------------------

const dictValue = (d: string) => fc.constantFrom(...dict(d));
const maybe = <T>(a: fc.Arbitrary<T>, freq = 6): fc.Arbitrary<T | null> => fc.option(a, { nil: null, freq });

const publicPart: fc.Arbitrary<RecordRow> = fc.record({
  method: dictValue('methods'),
  status: fc.integer({ min: 0, max: 599 }),
  kind: dictValue('kinds'),
  endpoint: dictValue('endpoints'),
  host: dictValue('hosts'),
  start_ms: fc.integer({ min: 0, max: 6000 }),
  duration_ms: maybe(fc.integer({ min: 0, max: 3000 })),
  req_bytes: fc.nat(5000),
  res_bytes: fc.nat(5000),
  error_code: dictValue('error_codes'),
});

/** Every field the file generators write that is not Public. Their presence (null or not) is Public (`has_header.*`). */
export const HIDDEN_FIELDS = [
  'header.authorization',
  'header.cookie',
  'header.set-cookie',
  'req_body',
  'res_body',
  'header.x-id',
  'header.x-session',
  'query.email',
  'query.id',
] as const;

/** The names of the Public fields every generated record carries. */
export const PUBLIC_FIELDS = [
  'method',
  'status',
  'kind',
  'endpoint',
  'host',
  'start_ms',
  'duration_ms',
  'req_bytes',
  'res_bytes',
  'error_code',
] as const;

/** True when the schema labels every hidden field Secret or Sealed and every written public field Public. */
export function hiddenFieldsAreNotPublic(): boolean {
  return (
    HIDDEN_FIELDS.every((f) => lookupField(HAR_SCHEMA, f)?.label !== 'public') &&
    PUBLIC_FIELDS.every((f) => lookupField(HAR_SCHEMA, f)?.label === 'public')
  );
}

const hiddenValue = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...POOL) },
  { weight: 1, arbitrary: fc.string({ minLength: 1, maxLength: 5 }) },
);
// Either absent in both files, or present in both with different values: presence is Public, the value is not.
const hiddenPair = fc.option(
  fc.tuple(hiddenValue, hiddenValue).filter(([a, b]) => a !== b),
  { nil: null, freq: 3 },
);

/** One record in each file: the same Public fields, different Secret and Sealed values. */
const rowPair: fc.Arbitrary<[RecordRow, RecordRow]> = fc
  .tuple(publicPart, fc.tuple(...HIDDEN_FIELDS.map(() => hiddenPair)))
  .map(([pub, hidden]) => {
    const a: RecordRow = { ...pub };
    const b: RecordRow = { ...pub };
    HIDDEN_FIELDS.forEach((f, i) => {
      const pair = hidden[i] ?? null;
      a[f] = pair === null ? null : pair[0];
      b[f] = pair === null ? null : pair[1];
    });
    return [a, b];
  });

export interface FilePair {
  a: RecordRow[];
  b: RecordRow[];
}

/** Two files with the same records in the same order and timing, differing only in Secret and Sealed values. */
export const twinFiles: fc.Arbitrary<FilePair> = fc
  .array(rowPair, { minLength: 0, maxLength: 10 })
  .map((ps) => ({ a: ps.map((p) => p[0]), b: ps.map((p) => p[1]) }));

/** An unrelated file: its own records, its own everything. */
export const anyFile: fc.Arbitrary<RecordRow[]> = twinFiles.map((p) => p.a);
