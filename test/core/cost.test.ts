import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_GROUPS } from '../../packages/core/src/config';
import { bitsFor, costBits, countOutputs } from '../../packages/core/src/probe/cost';
import type { Label } from '../../packages/core/src/types/labels';
import type { OutputShape, TypedProbe } from '../../packages/core/src/types/probe';
import { edgesArb } from './probe-gen';

type Declassifier = TypedProbe['declassifier'];

const DICTS = { d0: [], d3: ['a', 'b', 'c'], d50: Array.from({ length: 50 }, (_, i) => `v${i}`) };
const buckets = (k: number): OutputShape => ({
  kind: 'buckets',
  edges: Array.from({ length: k }, (_, i) => i),
});
const grouped = (groups: number, inner: OutputShape): OutputShape => ({
  kind: 'grouped',
  by: 'f',
  groups,
  inner,
});

describe('bitsFor = ceil(log2(n)) in exact integer arithmetic', () => {
  it.each([
    [1, 0],
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 3],
    [8, 3],
    [9, 4],
    [1024, 10],
    [1025, 11],
  ])('bitsFor(%i) = %i', (n, b) => expect(bitsFor(n)).toBe(b));
});

describe('costBits: the table in probe-language §5.3', () => {
  it.each<[string, OutputShape, Declassifier, number]>([
    ['exists() as bool', { kind: 'bool' }, 'exists', 1],
    ['same(...) as bool', { kind: 'bool' }, 'same', 1],
    ['count, 1 edge', buckets(1), 'bucketed-count', 0],
    ['count, 2 edges', buckets(2), 'bucketed-count', 1],
    ['count, 3 edges', buckets(3), 'bucketed-count', 2],
    ['count, 4 edges', buckets(4), 'bucketed-count', 2],
    ['count, 5 edges', buckets(5), 'bucketed-count', 3],
    ['count, 8 edges', buckets(8), 'bucketed-count', 3],
    ['count, 2 edges, 2 listed groups (example 10)', grouped(3, buckets(2)), 'bucketed-count', 3],
    ['exists, 7 listed groups', grouped(8, { kind: 'bool' }), 'exists', 8],
    ['count, 8 edges, 7 listed groups', grouped(8, buckets(8)), 'bucketed-count', 24],
  ])('Secret %s', (_name, shape, d, cost) => expect(costBits('secret', shape, d, DICTS)).toBe(cost));

  it('Public results cost 0 whatever the shape', () => {
    for (const shape of [
      { kind: 'bool' } as const,
      buckets(8),
      grouped(8, buckets(8)),
      { kind: 'dict', dict: 'd50' } as const,
    ])
      expect(costBits('public', shape, 'none', DICTS)).toBe(0);
  });

  it('more than 8 groups in total is too-many-outputs', () => {
    expect(() => costBits('public', grouped(MAX_GROUPS + 1, { kind: 'bool' }), 'exists', DICTS)).toThrow(
      expect.objectContaining({ rule: 'too-many-outputs' }),
    );
  });
});

describe('countOutputs', () => {
  it.each<[OutputShape, number]>([
    [{ kind: 'bool' }, 2],
    [buckets(5), 5],
    [{ kind: 'dict', dict: 'd3' }, 4],
    [{ kind: 'dict', dict: 'd0' }, 1],
    [grouped(3, buckets(2)), 8],
  ])('%j has %i outputs', (shape, n) => expect(countOutputs(shape, DICTS)).toBe(n));

  it('an unknown dictionary has only the "no match" output (index 0)', () => {
    expect(countOutputs({ kind: 'dict', dict: 'constructor' }, DICTS)).toBe(1);
  });
});

// P-5: cost is at least log2 of the number of possible outputs, rounded up, for every non-Public result.
const inner: fc.Arbitrary<[OutputShape, Declassifier]> = fc.oneof(
  fc
    .constantFrom<Declassifier>('exists', 'same')
    .map((d): [OutputShape, Declassifier] => [{ kind: 'bool' }, d]),
  edgesArb.map((edges): [OutputShape, Declassifier] => [{ kind: 'buckets', edges }, 'bucketed-count']),
  fc
    .constantFrom('d0', 'd3', 'd50')
    .map((dict): [OutputShape, Declassifier] => [{ kind: 'dict', dict }, 'none']),
);
const shapes: fc.Arbitrary<[OutputShape, Declassifier]> = fc.oneof(
  inner,
  fc
    .tuple(fc.integer({ min: 1, max: MAX_GROUPS }), inner)
    .map(([g, [s, d]]): [OutputShape, Declassifier] => [grouped(g, s), d]),
);

describe('P-5 property: cost >= ceil(log2(outputs))', () => {
  it('holds for random shapes with a Secret or Sealed result', async () => {
    await fc.assert(
      fc.property(shapes, fc.constantFrom<Label>('secret', 'sealed'), ([shape, d], label) => {
        expect(costBits(label, shape, d, DICTS)).toBeGreaterThanOrEqual(bitsFor(countOutputs(shape, DICTS)));
      }),
      { numRuns: 500 },
    );
  });
});
