// The synthetic twin (p2-synthetic-twin): a file made from the public schema and a seed, nothing else. These tests say
// what that means: the same seed gives the same file, every value is one the parsers would accept, the generator has no
// way to read a file (no such input, no ambient state, no import that could), and the real evaluator can run on it.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import { coerceValue } from '../../packages/parsers/src/rows';
import { parseHar } from '../../packages/parsers/src/har';
import {
  TWIN_MAX_GAP_MS,
  TWIN_MAX_RECORDS,
  TWIN_OPAQUE_VALUES,
  TWIN_PRESENT_PERCENT,
  TWIN_RECORDS,
  TWIN_VALUE_SPAN,
} from '../../packages/core/src/config';
import { lookupField } from '../../packages/core/src/gate/schema';
import { checkShape, evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { HAR_SCHEMA, LINES_SCHEMA } from '../../packages/core/src/schemas';
import { fieldNamesOf } from '../../packages/core/src/twin/names';
import { TWIN_MARK, generateTwin } from '../../packages/core/src/twin/generate';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';
import { CORE_SOURCES, staticSpecifiers } from '../contracts/support';

const probes = (packJson.probes as { id: string; text: string }[]).map((p) => p.text);
const valuesOf = (rows: RecordRow[], field: string): (number | string | null | undefined)[] => rows.map((r) => r[field]);
const distinct = (xs: unknown[]): number => new Set(xs).size;

describe('twin: deterministic per seed', () => {
  it('gives equal rows for equal seeds and different rows for different seeds', () => {
    expect(generateTwin(HAR_SCHEMA, { seed: 7 })).toEqual(generateTwin(HAR_SCHEMA, { seed: 7 }));
    expect(generateTwin(HAR_SCHEMA, { seed: 7 }).rows).not.toEqual(generateTwin(HAR_SCHEMA, { seed: 8 }).rows);
    expect(generateTwin(LINES_SCHEMA, { seed: 1 })).toEqual(generateTwin(LINES_SCHEMA, { seed: 1 }));
  });

  it('echoes the schema id and the seed it was made from', () => {
    const twin = generateTwin(HAR_SCHEMA, { seed: 42 });
    expect(twin.schemaId).toBe('har/1');
    expect(twin.seed).toBe(42);
  });

  it('treats a seed that is not a whole number as its whole part, so a seed is always reproducible', () => {
    expect(generateTwin(HAR_SCHEMA, { seed: 3.9 })).toEqual(generateTwin(HAR_SCHEMA, { seed: 3 }));
    expect(generateTwin(HAR_SCHEMA, { seed: Number.NaN }).rows.length).toBe(TWIN_RECORDS);
  });
});

describe('twin: config (config-thresholds §8.1)', () => {
  it('keeps each number inside its documented safe range, and the default count under the cap', () => {
    expect(TWIN_RECORDS).toBeGreaterThanOrEqual(50);
    expect(TWIN_RECORDS).toBeLessThanOrEqual(TWIN_MAX_RECORDS);
    expect(TWIN_MAX_RECORDS).toBeLessThanOrEqual(2_000);
    expect(TWIN_MAX_GAP_MS).toBeGreaterThanOrEqual(500);
    expect(TWIN_MAX_GAP_MS).toBeLessThanOrEqual(10_000);
    expect(TWIN_VALUE_SPAN).toBeGreaterThanOrEqual(1_000);
    expect(TWIN_OPAQUE_VALUES).toBeGreaterThanOrEqual(2);
    expect(TWIN_PRESENT_PERCENT).toBeGreaterThanOrEqual(20);
    expect(TWIN_PRESENT_PERCENT).toBeLessThanOrEqual(90);
  });
});

describe('twin: how many records', () => {
  it('makes TWIN_RECORDS by default', () => {
    expect(generateTwin(HAR_SCHEMA, { seed: 1 }).rows).toHaveLength(TWIN_RECORDS);
  });

  it('honours a smaller count and caps a larger one at TWIN_MAX_RECORDS', () => {
    expect(generateTwin(HAR_SCHEMA, { seed: 1, records: 5 }).rows).toHaveLength(5);
    expect(generateTwin(HAR_SCHEMA, { seed: 1, records: 10 * TWIN_MAX_RECORDS }).rows).toHaveLength(TWIN_MAX_RECORDS);
    expect(generateTwin(HAR_SCHEMA, { seed: 1, records: 0 }).rows).toHaveLength(1);
    expect(generateTwin(HAR_SCHEMA, { seed: 1, records: -4 }).rows).toHaveLength(1);
  });
});

describe('twin: matches the schema', () => {
  const schemas: Schema[] = [HAR_SCHEMA, LINES_SCHEMA];

  it('uses only field names the schema knows, and every value is one the parsers would keep', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), fc.constantFrom(...schemas), (seed, schema) => {
        for (const row of generateTwin(schema, { seed, records: 40 }).rows) {
          for (const [name, value] of Object.entries(row)) {
            const spec = lookupField(schema, name);
            expect(spec, name).toBeDefined();
            if (spec === undefined) continue;
            expect(coerceValue(value, spec.type, schema), name).toBe(value);
            expect(value, name).not.toBeNull();
          }
        }
      }),
      { numRuns: 60 },
    );
  });

  it('gives every row every field that is not optional', () => {
    const rows = generateTwin(HAR_SCHEMA, { seed: 2 }).rows;
    for (const name of ['method', 'status', 'kind', 'endpoint', 'host', 'start_ms', 'duration_ms', 'req_bytes', 'res_bytes', 'error_code']) {
      expect(rows.every((r) => r[name] !== undefined && r[name] !== null), name).toBe(true);
    }
    const lines = generateTwin(LINES_SCHEMA, { seed: 2 }).rows;
    for (const name of ['start_ms', 'level', 'component', 'message_template']) {
      expect(lines.every((r) => r[name] !== undefined && r[name] !== null), name).toBe(true);
    }
  });

  it('never makes has_header.* keys: the evaluator derives them from header presence, as it does for a real file', () => {
    const rows = generateTwin(HAR_SCHEMA, { seed: 2, names: ['has_header.x-trace-id'] }).rows;
    expect(rows.flatMap((r) => Object.keys(r)).filter((k) => k.startsWith('has_header.'))).toEqual([]);
    expect(rows.some((r) => r['header.x-trace-id'] !== undefined)).toBe(true);
  });

  it('keeps numbers inside the field type and the offsets in order from 0', () => {
    for (const seed of [1, 2, 3]) {
      const rows = generateTwin(HAR_SCHEMA, { seed }).rows;
      const starts = valuesOf(rows, 'start_ms') as number[];
      expect(starts[0]).toBe(0);
      expect(starts.every((v, i) => i === 0 || v >= (starts[i - 1] ?? 0))).toBe(true);
      expect(Math.max(...(valuesOf(rows, 'duration_ms') as number[]))).toBeLessThanOrEqual(TWIN_VALUE_SPAN);
      expect((valuesOf(rows, 'status') as number[]).every((s) => s >= 0 && s <= 599)).toBe(true);
    }
  });

  it('has enough variety to develop a probe on: several statuses, kinds and endpoints', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const rows = generateTwin(HAR_SCHEMA, { seed }).rows;
      expect(distinct(valuesOf(rows, 'status')), `status seed ${seed}`).toBeGreaterThan(3);
      expect(distinct(valuesOf(rows, 'kind')), `kind seed ${seed}`).toBeGreaterThan(2);
      expect(distinct(valuesOf(rows, 'endpoint')), `endpoint seed ${seed}`).toBeGreaterThan(2);
      expect(valuesOf(rows, 'status').includes(401), `a 401 exists, seed ${seed}`).toBe(true);
    }
  });

  it('makes opaque values that are plainly markers, from a small pool, and leaves some absent', () => {
    const rows = generateTwin(HAR_SCHEMA, { seed: 9 }).rows;
    const opaque = rows.flatMap((r) => Object.entries(r).filter(([k]) => /^(header|query)\.|_body$/.test(k)).map(([, v]) => v));
    expect(opaque.length).toBeGreaterThan(0);
    for (const v of opaque) expect(v).toMatch(new RegExp(`^${TWIN_MARK}-\\d+$`));
    const cookie = valuesOf(rows, 'header.cookie');
    expect(cookie.some((v) => v === undefined)).toBe(true);
    expect(cookie.some((v) => typeof v === 'string')).toBe(true);
    expect(distinct(cookie.filter((v) => v !== undefined))).toBeLessThanOrEqual(TWIN_OPAQUE_VALUES);
    // Nothing that looks like a real credential or a person: the demo-data rule (competition-rules §6).
    expect(JSON.stringify(rows)).not.toMatch(/@|Bearer|eyJ/);
  });
});

describe('twin: names the probe itself mentions', () => {
  it('adds a column for a wildcard name the schema allows, in some rows and not in others', () => {
    const rows = generateTwin(HAR_SCHEMA, { seed: 4, names: ['header.x-trace-id', 'query.page'] }).rows;
    for (const name of ['header.x-trace-id', 'query.page']) {
      const col = valuesOf(rows, name);
      expect(col.some((v) => v !== undefined), name).toBe(true);
      expect(col.some((v) => v === undefined), name).toBe(true);
    }
  });

  it('ignores a name the schema does not know, and a name that is already an exact field', () => {
    const plain = generateTwin(HAR_SCHEMA, { seed: 4 });
    const odd = generateTwin(HAR_SCHEMA, { seed: 4, names: ['bogus.name', 'status', 'nodots', 'header.', '.x'] });
    expect(odd).toEqual(plain);
  });

  it('reads the names from a probe: where, window, group, output and picked fields', () => {
    const ast = parseProbe(
      'from requests where header("x-a") == "synthetic-1" and after(query("b") == "x", within 2000ms) and has_header("c") == 1 ' +
        'group by kind in ["login"] return count() in buckets [0, 1]',
    );
    expect(fieldNamesOf(ast).sort()).toEqual(['has_header.c', 'header.x-a', 'kind', 'query.b'].sort());
    expect(fieldNamesOf(parseProbe('from requests return same(first.header("cookie"), last.header("x-b")) as bool')).sort()).toEqual([
      'header.cookie',
      'header.x-b',
    ]);
    expect(fieldNamesOf(parseProbe('from requests where status in [401, 403] return p95(duration_ms) in buckets [0, 100]')).sort()).toEqual([
      'duration_ms',
      'status',
    ]);
  });
});

describe('twin: it cannot read a real file', () => {
  it('has no input that could carry one: the signature is a schema and plain options', () => {
    expect(generateTwin.length).toBe(2);
  });

  it('is not changed by real files being parsed before it, so there is no ambient state to read from', () => {
    const before = generateTwin(HAR_SCHEMA, { seed: 11 });
    const real = JSON.stringify({
      log: { entries: [{ startedDateTime: '2026-12-01T10:00:00Z', time: 12, request: { method: 'GET', url: 'https://app.acme.example/auth/refresh', headers: [{ name: 'Cookie', value: 'sid=REAL-SECRET' }] }, response: { status: 401, content: { size: 3, text: 'ana@acme.example' } } }] },
    });
    parseHar(real, HAR_SCHEMA);
    expect(generateTwin(HAR_SCHEMA, { seed: 11 })).toEqual(before);
    expect(JSON.stringify(before)).not.toContain('REAL-SECRET');
  });

  it('is made from files that import only types, config and the schema lookup: no parser, no evaluator, no package', () => {
    const files = Object.keys(CORE_SOURCES).filter((f) => f.startsWith('twin/'));
    expect(files.sort()).toEqual(['twin/generate.ts', 'twin/names.ts']);
    const allowed = /^\.\.?\/(types\/labels|probe\/ast|probe\/exhaustive|config|gate\/schema|generate)$/;
    for (const f of files) {
      for (const spec of staticSpecifiers(f)) expect(spec, `${f} imports ${spec}`).toMatch(allowed);
    }
  });
});

describe('twin: the real evaluator runs on it', () => {
  it('answers every demo probe with a value that fits its declared shape, for several seeds', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), (seed) => {
        for (const text of probes) {
          const probe = { id: 'p', text, schemaId: 'har/1', sender: '', sig: '' };
          const typed = typeProbe(probe, parseProbe(text), HAR_SCHEMA);
          const twin = generateTwin(HAR_SCHEMA, { seed, names: fieldNamesOf(typed.ast) });
          const value = evaluate(typed, twin.rows, HAR_SCHEMA);
          const groups = typed.ast.group === undefined ? 0 : typed.ast.group.values.length + 1;
          expect(() => checkShape(typed.shape, value, { schema: HAR_SCHEMA, groups })).not.toThrow();
        }
      }),
      { numRuns: 25 },
    );
  });

  it('gives the planted refresh probe something to find on at least one seed, and not on every seed', () => {
    const text = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';
    const typed = typeProbe({ id: 'p', text, schemaId: 'har/1', sender: '', sig: '' }, parseProbe(text), HAR_SCHEMA);
    const answers = new Set<unknown>();
    for (let seed = 1; seed <= 30; seed++) answers.add(evaluate(typed, generateTwin(HAR_SCHEMA, { seed }).rows, HAR_SCHEMA));
    expect(answers.size).toBeGreaterThan(1);
  });
});
