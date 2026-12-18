// The synthetic twin (p2-synthetic-twin): a made-up file with the same schema as the customer's, built from that schema
// and a seed and from nothing else. It has no parameter that could carry a file, a record or a number measured on one,
// so it releases zero bits and can be made on the vendor's side (I-1, I-2). It is not the test helper `genTwin` of
// docs/testing.md, which copies a real file. Pure: a seeded generator, no clock, no `Math.random` (P-8).
import { TWIN_MAX_GAP_MS, TWIN_MAX_RECORDS, TWIN_OPAQUE_VALUES, TWIN_PRESENT_PERCENT, TWIN_RECORDS, TWIN_VALUE_SPAN } from '../config';
import { lookupField } from '../gate/schema';
import { exhaustive } from '../probe/exhaustive';
import type { FieldType, RecordRow, Schema } from '../types/labels';

/** Every opaque value starts with this, so a twin value can never pass for a real token, address or identifier. */
export const TWIN_MARK = 'synthetic';

export interface TwinOptions {
  /** A whole number; anything else is cut to its whole part (NaN becomes 0). The same seed always gives the same file. */
  seed: number;
  /** How many records. Default `TWIN_RECORDS`, at least 1, at most `TWIN_MAX_RECORDS`. */
  records?: number;
  /** Extra field names, normally the ones the probe mentions. A name the schema does not know is ignored. */
  names?: readonly string[];
}

export interface Twin {
  readonly schemaId: string;
  /** The seed as used (a whole number from 0 to 2^32 - 1). */
  readonly seed: number;
  readonly rows: RecordRow[];
}

// Ordinary HTTP codes. A uniform draw over 0 to 599 would make `status == 401` match nothing, which teaches a vendor
// nothing. Public vocabulary, not a measurement of any file.
const INT_HINTS: Readonly<Record<string, readonly number[]>> = {
  status: [200, 200, 200, 201, 204, 301, 304, 400, 401, 401, 403, 404, 429, 500, 502, 503],
};

// Names for the open-ended families (`header.*`, `query.*`) so a twin has some of them. Common names, not data.
const FAMILY_NAMES: Readonly<Record<string, readonly string[]>> = {
  header: ['x-request-id', 'user-agent', 'accept', 'content-type'],
  query: ['page', 'sort', 'q'],
};

// The evaluator derives `has_header.x` from `header.x`, as the HAR parser leaves it to do, so it is never a column.
const DERIVED = 'has_header.';

type Rng = () => number;

/** mulberry32: a small integer generator. Deterministic across engines (integer steps, one exact division). */
function makeRng(seed: number): Rng {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from 0 to n - 1. */
const below = (rng: Rng, n: number): number => Math.floor(rng() * n);

interface Column {
  name: string;
  type: FieldType;
  /** Values that may be absent in a real file (headers, query values, bodies) are absent in some twin rows. */
  optional: boolean;
  hints: readonly number[];
}

function columnsOf(schema: Schema, extra: readonly string[]): Column[] {
  const families = schema.fields.filter((f) => f.name.endsWith('.*')).map((f) => f.name.slice(0, -1)); // "header."
  const columns: Column[] = [];
  const seen = new Set<string>();
  const add = (name: string, type: FieldType): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const range = type.kind === 'int' ? type : undefined;
    const hints = Object.hasOwn(INT_HINTS, name) ? (INT_HINTS[name] ?? []) : [];
    columns.push({
      name,
      type,
      optional: type.kind === 'opaque' || families.some((p) => name.startsWith(p)),
      hints: range === undefined ? [] : hints.filter((v) => v >= range.min && v <= range.max),
    });
  };
  for (const f of schema.fields) if (!f.name.endsWith('.*')) add(f.name, f.type);
  for (const f of schema.fields) {
    if (!f.name.endsWith('.*') || f.name.startsWith(DERIVED)) continue;
    const family = f.name.slice(0, -2);
    for (const n of Object.hasOwn(FAMILY_NAMES, family) ? (FAMILY_NAMES[family] ?? []) : []) add(`${family}.${n}`, f.type);
  }
  for (const raw of extra) {
    const name = raw.startsWith(DERIVED) ? `header.${raw.slice(DERIVED.length)}` : raw;
    const spec = name.endsWith('.*') ? undefined : lookupField(schema, name);
    if (spec !== undefined) add(name, spec.type);
  }
  return columns;
}

function valueOf(c: Column, rng: Rng, clock: number, schema: Schema): number | string | undefined {
  const type = c.type;
  switch (type.kind) {
    case 'dict': {
      const entries = Object.hasOwn(schema.dictionaries, type.dict) ? schema.dictionaries[type.dict] : undefined;
      return entries === undefined || entries.length === 0 ? undefined : entries[below(rng, entries.length)];
    }
    case 'int': {
      if (c.hints.length > 0) return c.hints[below(rng, c.hints.length)];
      return type.min + below(rng, Math.min(type.max, type.min + TWIN_VALUE_SPAN) - type.min + 1);
    }
    case 'ms':
      return c.name === 'start_ms' ? clock : below(rng, TWIN_VALUE_SPAN + 1);
    case 'opaque':
      return `${TWIN_MARK}-${below(rng, TWIN_OPAQUE_VALUES)}`;
    default:
      return exhaustive(type);
  }
}

function recordCount(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) return TWIN_RECORDS;
  return Math.min(TWIN_MAX_RECORDS, Math.max(1, Math.trunc(requested)));
}

/**
 * A synthetic file for `schema`: rows in the shape the parsers produce, every value valid for its field. The labels are
 * the schema's own and are not carried by the rows. Same schema, same options, same rows.
 */
export function generateTwin(schema: Schema, options: TwinOptions): Twin {
  const seed = Number.isFinite(options.seed) ? Math.trunc(options.seed) >>> 0 : 0;
  const rng = makeRng(seed);
  const columns = columnsOf(schema, options.names ?? []);
  const rows: RecordRow[] = [];
  let clock = 0;
  for (let i = 0; i < recordCount(options.records); i++) {
    if (i > 0) clock += below(rng, TWIN_MAX_GAP_MS + 1);
    const row: RecordRow = {};
    for (const c of columns) {
      if (c.optional && below(rng, 100) >= TWIN_PRESENT_PERCENT) continue;
      const value = valueOf(c, rng, clock, schema);
      if (value !== undefined) row[c.name] = value;
    }
    rows.push(row);
  }
  return { schemaId: schema.id, seed, rows };
}
