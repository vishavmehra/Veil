// P-5 (constraints §3, technical-doc §5.2, testing.md §3.5): the charged cost is at least the base-2 logarithm of the
// number of possible outputs, rounded up. A deterministic answer with m possible values reveals at most log2(m) bits,
// so a price below that is a leak the ledger does not see. Public results are free.
//
// The number of outputs is counted here from the shape alone: bool 2; k buckets k; dict |D| + 1 (index 0 is "no match or
// not in the dictionary"); grouped inner ^ groups, where groups counts the implicit "other" group.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_BUCKETS, MAX_GROUPS } from '../../packages/core/src/config';
import { ProbeError } from '../../packages/core/src/errors';
import { costBits } from '../../packages/core/src/probe/cost';
import type { Label, Schema } from '../../packages/core/src/types/labels';
import type { OutputShape, TypedProbe } from '../../packages/core/src/types/probe';
import { HAR_SCHEMA, typedProbe } from './har-gen';

type Declassifier = TypedProbe['declassifier'];

/** Number of distinct values a shape can take. */
function outputsOf(shape: OutputShape, dictionaries: Schema['dictionaries']): bigint {
  switch (shape.kind) {
    case 'bool':
      return 2n;
    case 'buckets':
      return BigInt(shape.edges.length);
    case 'dict':
      return BigInt((dictionaries[shape.dict] ?? []).length + 1);
    case 'grouped':
      return outputsOf(shape.inner, dictionaries) ** BigInt(shape.groups);
  }
}

/** ceil(log2 n), exactly: the bit length of n - 1. */
const ceilLog2 = (n: bigint): number => (n <= 1n ? 0 : (n - 1n).toString(2).length);

const entries = (n: number): string[] => Array.from({ length: n }, (_, i) => `v${i}`);
const DICTS: Schema['dictionaries'] = Object.fromEntries([0, 1, 2, 3, 6, 7, 8, 15, 16].map((n) => [`d${n}`, entries(n)]));

/** Every scalar shape up to the caps, with a declassifier of the kind the typer would give it. */
function scalarShapes(): { shape: OutputShape; declassifier: Declassifier }[] {
  const out: { shape: OutputShape; declassifier: Declassifier }[] = [
    { shape: { kind: 'bool' }, declassifier: 'exists' },
    { shape: { kind: 'bool' }, declassifier: 'same' },
    { shape: { kind: 'bool' }, declassifier: 'none' },
  ];
  for (let k = 1; k <= MAX_BUCKETS; k++) {
    const edges = Array.from({ length: k }, (_, i) => i * 10);
    out.push({ shape: { kind: 'buckets', edges }, declassifier: 'bucketed-count' });
    out.push({ shape: { kind: 'buckets', edges }, declassifier: 'none' });
  }
  for (const dict of Object.keys(DICTS)) out.push({ shape: { kind: 'dict', dict }, declassifier: 'none' });
  return out;
}

describe('the price of every shape up to the caps (P-5)', () => {
  const scalars = scalarShapes();

  it('is at least ceil(log2(outputs)) for a Secret scalar shape', () => {
    for (const { shape, declassifier } of scalars) {
      const bits = costBits('secret', shape, declassifier, DICTS);
      expect(bits, JSON.stringify(shape)).toBeGreaterThanOrEqual(ceilLog2(outputsOf(shape, DICTS)));
    }
  });

  it('is at least ceil(log2(outputs)) for a Secret shape grouped over up to 8 groups', () => {
    for (const { shape: inner, declassifier } of scalars) {
      for (let groups = 1; groups <= MAX_GROUPS; groups++) {
        const shape: OutputShape = { kind: 'grouped', by: 'kind', groups, inner };
        const bits = costBits('secret', shape, declassifier, DICTS);
        expect(bits, JSON.stringify(shape)).toBeGreaterThanOrEqual(ceilLog2(outputsOf(shape, DICTS)));
      }
    }
  });

  it('is exactly 0 for every Public shape, grouped or not', () => {
    for (const { shape: inner, declassifier } of scalars) {
      expect(costBits('public', inner, declassifier, DICTS)).toBe(0);
      for (let groups = 1; groups <= MAX_GROUPS; groups++) {
        expect(costBits('public', { kind: 'grouped', by: 'kind', groups, inner }, declassifier, DICTS)).toBe(0);
      }
    }
  });

  it('refuses more than the cap of groups instead of pricing them', () => {
    const shape: OutputShape = { kind: 'grouped', by: 'kind', groups: MAX_GROUPS + 1, inner: { kind: 'bool' } };
    for (const label of ['public', 'secret'] as const) {
      expect(() => costBits(label, shape, 'exists', DICTS)).toThrow(ProbeError);
    }
  });

  it('counts a few shapes the way the documentation does', () => {
    expect(ceilLog2(outputsOf({ kind: 'bool' }, DICTS))).toBe(1);
    expect(ceilLog2(outputsOf({ kind: 'buckets', edges: [0, 1, 5] }, DICTS))).toBe(2);
    expect(ceilLog2(outputsOf({ kind: 'dict', dict: 'd7' }, DICTS))).toBe(3); // 7 entries + index 0 = 8 values
    expect(ceilLog2(outputsOf({ kind: 'dict', dict: 'd8' }, DICTS))).toBe(4); // 9 values
    expect(ceilLog2(outputsOf({ kind: 'grouped', by: 'k', groups: 3, inner: { kind: 'bool' } }, DICTS))).toBe(3);
    expect(ceilLog2(outputsOf({ kind: 'grouped', by: 'k', groups: 2, inner: { kind: 'buckets', edges: [0, 1, 2, 3, 4, 5, 6, 7] } }, DICTS))).toBe(6);
  });
});

describe('the price of generated probes (P-5)', () => {
  it('is 0 when the typer labels the result Public, and at least ceil(log2(outputs)) when it labels it Secret', async () => {
    let secret = 0;
    let grouped = 0;
    await fc.assert(
      fc.property(typedProbe, (t) => {
        const label: Label = t.resultLabel;
        if (label === 'public') {
          expect(t.costBits, t.probe.text).toBe(0);
        } else if (label === 'secret') {
          secret++;
          if (t.shape.kind === 'grouped') grouped++;
          expect(t.costBits, t.probe.text).toBeGreaterThanOrEqual(ceilLog2(outputsOf(t.shape, HAR_SCHEMA.dictionaries)));
        }
      }),
      { numRuns: 1000 },
    );
    // Not vacuous: the run priced Secret probes, and grouped ones among them.
    expect(secret).toBeGreaterThan(50);
    expect(grouped).toBeGreaterThan(5);
  });

  it('describes a grouped probe with one more group than it lists', async () => {
    await fc.assert(
      fc.property(
        typedProbe.filter((t) => t.ast.group !== undefined),
        (t) => {
          expect(t.shape.kind).toBe('grouped');
          if (t.shape.kind === 'grouped') expect(t.shape.groups).toBe((t.ast.group?.values.length ?? 0) + 1);
        },
      ),
      { numRuns: 200 },
    );
  });
});
