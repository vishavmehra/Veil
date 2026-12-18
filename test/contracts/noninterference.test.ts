// P-2 and AT-05 (constraints §3, testing.md §3.2): the central claim. If two files agree on every Public field, any
// probe the typer labels Public answers the same on both. The files here differ ONLY in Secret and Sealed values: the
// same records in the same order, with the same Public values and timing; a header or query value is present in both
// or in neither (presence is Public through `has_header.*`), but its value is a different one.
//
// A failure means the typer under-labelled a probe (the implicit-flow join through `where`, `group by` or a window was
// dropped) or the evaluator read a field the typer did not account for.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import type { RecordRow } from '../../packages/core/src/types/labels';
import type { TypedProbe } from '../../packages/core/src/types/probe';
import { HAR_SCHEMA, HIDDEN_FIELDS, hiddenFieldsAreNotPublic, tryType, twinFiles, typedProbe } from './har-gen';

const PAIRS = 500;
const PROBES = 200;

const answer = (t: TypedProbe, rows: RecordRow[]) => evaluate(t, rows, HAR_SCHEMA);

describe('the twin files differ only where they may', () => {
  it('writes Secret and Sealed values only into fields the schema does not label Public', () => {
    expect(hiddenFieldsAreNotPublic()).toBe(true);
  });

  it('keeps every Public value, the order and the presence of each hidden field, and changes the rest', async () => {
    let changed = 0;
    await fc.assert(
      fc.property(twinFiles, ({ a, b }) => {
        expect(b).toHaveLength(a.length);
        a.forEach((rowA, i) => {
          const rowB = b[i] as RecordRow;
          expect(Object.keys(rowB)).toEqual(Object.keys(rowA));
          for (const key of Object.keys(rowA)) {
            const label = lookupField(HAR_SCHEMA, key)?.label;
            if (label === 'public') expect(rowB[key]).toBe(rowA[key]);
            else if (rowA[key] === null) expect(rowB[key]).toBeNull();
            else {
              expect(rowB[key]).not.toBeNull();
              expect(rowB[key]).not.toBe(rowA[key]);
              changed++;
            }
          }
        });
      }),
      { numRuns: PAIRS },
    );
    expect(changed).toBeGreaterThan(0);
    expect(HIDDEN_FIELDS.length).toBeGreaterThan(0);
  });
});

// 200 probes the typer calls Public, crossed with 500 file pairs: every probe is run on every pair.
const publicProbes = await fc.sample(
  typedProbe.filter((t) => t.resultLabel === 'public'),
  { numRuns: PROBES },
);

describe('noninterference (P-2, AT-05)', () => {
  it('draws probes of every output kind, with filters, windows and groups, so the property is not vacuous', () => {
    expect(publicProbes).toHaveLength(PROBES);
    const outputs = new Set(publicProbes.map((t) => t.ast.output.kind));
    expect(outputs).toEqual(new Set(['agg-buckets', 'agg-bool', 'same', 'pick-dict']));
    expect(publicProbes.some((t) => t.ast.where !== undefined)).toBe(true);
    expect(publicProbes.some((t) => t.ast.group !== undefined)).toBe(true);
    expect(publicProbes.some((t) => JSON.stringify(t.ast.where ?? null).includes('"window"'))).toBe(true);
  });

  it('answers a Public probe identically on files that differ only in Secret and Sealed values', async () => {
    await fc.assert(
      fc.property(twinFiles, ({ a, b }) => {
        for (const t of publicProbes) {
          expect(answer(t, b), t.probe.text).toEqual(answer(t, a));
        }
      }),
      { numRuns: PAIRS },
    );
  }, 120_000);

  it('does the same for a fresh Public probe on every run, and shrinks to a minimal counterexample', async () => {
    await fc.assert(
      fc.property(
        twinFiles,
        typedProbe.filter((t) => t.resultLabel === 'public'),
        ({ a, b }, t) => {
          expect(answer(t, b), t.probe.text).toEqual(answer(t, a));
        },
      ),
      { numRuns: PAIRS },
    );
  });
});

describe('noninterference is not vacuous: a probe the typer calls Secret or Sealed does see the difference', () => {
  it('on a hand-written pair', () => {
    const rowA: RecordRow = { status: 401, start_ms: 0, 'header.authorization': 'tok-a' };
    const rowB: RecordRow = { status: 401, start_ms: 0, 'header.authorization': 'tok-b' };
    const t = tryType('from requests where header("authorization") == "tok-a" return exists() as bool');
    expect(t?.resultLabel).toBe('secret');
    expect(answer(t as TypedProbe, [rowA])).toBe(true);
    expect(answer(t as TypedProbe, [rowB])).toBe(false);

    const sealed = tryType('from requests where query("email") == "a@b.c" return count() in buckets [0, 1]');
    expect(sealed?.resultLabel).toBe('sealed');
    expect(answer(sealed as TypedProbe, [{ start_ms: 0, 'query.email': 'a@b.c' }])).toBe(1);
    expect(answer(sealed as TypedProbe, [{ start_ms: 0, 'query.email': 'x@y.z' }])).toBe(0);
  });

  it('on the generated pairs: some non-Public probe answers differently on some pair', async () => {
    const hidden = await fc.sample(
      typedProbe.filter((t) => t.resultLabel !== 'public'),
      { numRuns: PROBES },
    );
    const pairs = await fc.sample(twinFiles, { numRuns: PAIRS });
    const differs = hidden.some((t) => pairs.some(({ a, b }) => JSON.stringify(answer(t, a)) !== JSON.stringify(answer(t, b))));
    expect(differs).toBe(true);
  });
});
