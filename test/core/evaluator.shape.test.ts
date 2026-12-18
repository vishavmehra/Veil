// P-7 (constraints §3): nothing leaves the evaluator that is not a boolean, a bounded integer or an index.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_BUCKETS, MAX_GROUPS } from '../../packages/core/src/config';
import type { Group, Output, Pred } from '../../packages/core/src/probe/ast';
import { ShapeError, checkShape, evaluate } from '../../packages/core/src/probe/evaluator';
import type { ShapeEnv } from '../../packages/core/src/probe/evaluator';
import { HAR_SCHEMA } from '../../packages/core/src/schemas';
import type { AnswerValue } from '../../packages/core/src/types/answer';
import type { RecordRow } from '../../packages/core/src/types/labels';
import type { OutputShape } from '../../packages/core/src/types/probe';
import {
  after,
  and,
  before,
  bool,
  buckets,
  cmp,
  count,
  exists,
  field,
  header,
  inList,
  int,
  not,
  or,
  pick,
  probe,
  stat,
  str,
  typed,
} from '../helpers/typed';

const env = (groups = 0): ShapeEnv => ({ schema: HAR_SCHEMA, groups });
const kinds = HAR_SCHEMA.dictionaries.kinds ?? [];
const passes = (shape: OutputShape, value: AnswerValue, groups = 0) => () => checkShape(shape, value, env(groups));

describe('checkShape accepts', () => {
  it('a boolean for a bool shape', () => {
    expect(passes({ kind: 'bool' }, true)).not.toThrow();
    expect(passes({ kind: 'bool' }, false)).not.toThrow();
  });

  it('an index inside the bucket range, including both ends', () => {
    const shape: OutputShape = { kind: 'buckets', edges: [0, 1, 5, 20] };
    for (const i of [0, 1, 2, 3]) expect(passes(shape, i)).not.toThrow();
  });

  it('an index inside the dictionary', () => {
    const shape: OutputShape = { kind: 'dict', dict: 'kinds' };
    for (let i = 0; i < kinds.length; i++) expect(passes(shape, i)).not.toThrow();
  });

  it('exactly one in-range index per group', () => {
    const shape: OutputShape = { kind: 'grouped', by: 'kind', groups: 4, inner: { kind: 'buckets', edges: [0, 1, 5] } };
    expect(passes(shape, [0, 1, 2, 0], 4)).not.toThrow();
    const flags: OutputShape = { kind: 'grouped', by: 'kind', groups: 3, inner: { kind: 'bool' } };
    expect(passes(flags, [0, 1, 1], 3)).not.toThrow();
  });
});

describe('checkShape rejects', () => {
  const rejects = (shape: OutputShape, value: AnswerValue, groups = 0) =>
    expect(passes(shape, value, groups)).toThrow(ShapeError);

  it('a value of the wrong type', () => {
    rejects({ kind: 'bool' }, 1);
    rejects({ kind: 'bool' }, [true] as unknown as AnswerValue);
    rejects({ kind: 'buckets', edges: [0, 1] }, true);
    rejects({ kind: 'buckets', edges: [0, 1] }, [0]);
    rejects({ kind: 'dict', dict: 'kinds' }, false);
    rejects({ kind: 'grouped', by: 'kind', groups: 1, inner: { kind: 'bool' } }, 1, 1);
    rejects({ kind: 'grouped', by: 'kind', groups: 2, inner: { kind: 'bool' } }, [true, false] as unknown as AnswerValue, 2);
  });

  it('an index that is not a non-negative integer inside the range', () => {
    const shape: OutputShape = { kind: 'buckets', edges: [0, 1, 5] };
    for (const bad of [-1, 3, 4, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -0.5]) rejects(shape, bad);
    rejects({ kind: 'dict', dict: 'kinds' }, kinds.length);
  });

  it('a raw count or other unbounded number where an index is expected', () => {
    rejects({ kind: 'buckets', edges: [0, 1, 5, 20] }, 401);
    rejects({ kind: 'buckets', edges: [0, 1, 5, 20] }, 1_000_000);
  });

  it('a group array of the wrong length, or with a bad element', () => {
    const shape: OutputShape = { kind: 'grouped', by: 'kind', groups: 4, inner: { kind: 'buckets', edges: [0, 1, 5] } };
    rejects(shape, [0, 1, 2], 4);
    rejects(shape, [0, 1, 2, 0, 1], 4);
    rejects(shape, [], 4);
    rejects(shape, [0, 1, 3, 0], 4);
    rejects(shape, [0, -1, 2, 0], 4);
    rejects(shape, [0, 1.5, 2, 0], 4);
    // eslint-disable-next-line no-sparse-arrays -- a hole must not slip past the element check
    rejects(shape, [0, , 2, 0] as number[], 4);
  });

  it('a malformed shape, so that nothing passes', () => {
    rejects({ kind: 'buckets', edges: [] }, 0);
    rejects({ kind: 'buckets', edges: Array.from({ length: MAX_BUCKETS + 1 }, (_, i) => i) }, 0);
    rejects({ kind: 'dict', dict: 'no-such-dictionary' }, 0);
    rejects({ kind: 'dict', dict: 'constructor' }, 0);
    rejects({ kind: 'grouped', by: 'kind', groups: 1, inner: { kind: 'grouped', by: 'x', groups: 1, inner: { kind: 'bool' } } }, [0], 1);
    rejects({ kind: 'grouped', by: 'kind', groups: MAX_GROUPS + 1, inner: { kind: 'bool' } }, Array.from({ length: MAX_GROUPS + 1 }, () => 0), MAX_GROUPS + 1);
    rejects({ kind: 'grouped', by: 'kind', groups: 0, inner: { kind: 'bool' } }, [], 0);
  });

  it('with a message that never mentions the value', () => {
    try {
      checkShape({ kind: 'buckets', edges: [0, 1] }, 987_654, env());
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ShapeError);
      expect((e as Error).message).not.toContain('987654');
    }
  });
});

describe('evaluate runs the shape check last', () => {
  const rows: RecordRow[] = [{ status: 401, kind: 'api', start_ms: 0 }];

  it('throws when the declared shape does not fit what the AST computes', () => {
    const p = probe(undefined, buckets(count, [0, 1, 5]));
    const wrong = typed(p.ast, { kind: 'bool' });
    expect(() => evaluate(wrong, rows, HAR_SCHEMA)).toThrow(ShapeError);
    const tooSmall = typed(p.ast, { kind: 'buckets', edges: [0] }); // computes index 1, range is {0}
    expect(() => evaluate(tooSmall, rows, HAR_SCHEMA)).toThrow(ShapeError);
  });

  it('throws when a grouped answer meets an ungrouped shape, and the reverse', () => {
    const group: Group = { by: field('kind'), values: [str('api')] };
    const grouped = probe(undefined, bool(exists), group);
    expect(() => evaluate(typed(grouped.ast, { kind: 'bool' }), rows, HAR_SCHEMA)).toThrow(ShapeError);
    const plain = probe(undefined, bool(exists));
    expect(() => evaluate(typed(plain.ast, grouped.shape), rows, HAR_SCHEMA)).toThrow(ShapeError);
  });

  it('throws when a dictionary pick meets a dictionary of another size', () => {
    const out: Output = { kind: 'pick-dict', picked: pick('first', field('kind')), dict: 'kinds' };
    const p = probe(undefined, out);
    const other = typed(p.ast, { kind: 'dict', dict: 'hosts' }); // 4 entries; 'api' is index 4 in kinds
    expect(() => evaluate(other, rows, HAR_SCHEMA)).toThrow(ShapeError);
  });
});

// ---- property: whatever the rows and the probe, what evaluate returns passes the shape check ---------------------

const statusArb = fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 599 }));
const rowArb: fc.Arbitrary<RecordRow> = fc.record({
  status: statusArb,
  kind: fc.oneof(fc.constant(null), fc.constantFrom(...kinds)),
  start_ms: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 5000 })),
  duration_ms: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 3000 })),
  'header.cookie': fc.oneof(fc.constant(null), fc.constantFrom('a', 'b')),
  'header.authorization': fc.oneof(fc.constant(null), fc.constantFrom('x', 'y')),
});

const OPS = ['==', '!=', '<', '<=', '>', '>='] as const;
const STATS = ['min', 'max', 'p50', 'p95'] as const;
const PICKS = ['first', 'last'] as const;

const leafArb: fc.Arbitrary<Pred> = fc.oneof(
  fc.tuple(fc.constantFrom(...OPS), fc.integer({ min: 0, max: 600 })).map(([op, n]) =>
    cmp(op, field('status'), int(n)),
  ),
  fc.constantFrom(...kinds).map((k) => cmp('==', field('kind'), str(k))),
  fc.array(fc.integer({ min: 0, max: 600 }), { minLength: 1, maxLength: 4 }).map((ns) => inList(field('status'), ns.map(int))),
  fc.constant(cmp('!=', header('cookie'), header('authorization'))),
);

function predArb(depth: number): fc.Arbitrary<Pred> {
  if (depth <= 0) return leafArb;
  const sub = predArb(depth - 1);
  return fc.oneof(
    leafArb,
    sub.map(not),
    fc.array(sub, { minLength: 2, maxLength: 3 }).map((ps) => and(...ps)),
    fc.array(sub, { minLength: 2, maxLength: 3 }).map((ps) => or(...ps)),
    fc.tuple(sub, fc.integer({ min: 1, max: 6000 })).map(([p, n]) => after(p, n)),
    fc.tuple(sub, fc.integer({ min: 1, max: 6000 })).map(([p, n]) => before(p, n)),
  );
}

const edgesArb = fc
  .uniqueArray(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: MAX_BUCKETS })
  .map((xs) => xs.sort((a, b) => a - b));

const outputArb: fc.Arbitrary<Output> = fc.oneof(
  edgesArb.map((e) => buckets(count, e)),
  fc.tuple(fc.constantFrom(...STATS), edgesArb).map(([fn, e]) => buckets(stat(fn, field('duration_ms')), e)),
  fc.constantFrom(exists, count).map(bool),
  fc.tuple(fc.constantFrom(...PICKS), fc.constantFrom(...PICKS)).map(
    ([a, b]): Output => ({ kind: 'same', a: pick(a, header('cookie')), b: pick(b, header('cookie')) }),
  ),
  fc.constantFrom(...PICKS).map((w): Output => ({ kind: 'pick-dict', picked: pick(w, field('kind')), dict: 'kinds' })),
);

const groupArb: fc.Arbitrary<Group | undefined> = fc.oneof(
  fc.constant(undefined),
  fc
    .uniqueArray(fc.constantFrom(...kinds), { minLength: 1, maxLength: MAX_GROUPS - 1 })
    .map((vs): Group => ({ by: field('kind'), values: vs.map(str) })),
);

describe('property: evaluate output always passes checkShape', () => {
  it('holds for random rows, predicates, outputs and groupings', async () => {
    await fc.assert(
      fc.property(
        fc.array(rowArb, { maxLength: 40 }),
        fc.option(predArb(2), { nil: undefined }),
        outputArb,
        groupArb,
        (rows, where, output, group) => {
          const p = probe(where, output, group);
          const value = evaluate(p, rows, HAR_SCHEMA); // throws ShapeError if the shape check fails
          const groups = group === undefined ? 0 : group.values.length + 1;
          expect(() => checkShape(p.shape, value, { schema: HAR_SCHEMA, groups })).not.toThrow();
          if (group !== undefined) expect(Array.isArray(value) && value.length === groups).toBe(true);
        },
      ),
      { numRuns: 400 },
    );
  });

  it('holds for rows with arbitrary values in every field, including ones a parser would never produce', async () => {
    const wild = fc.record({
      status: fc.oneof(fc.constant(null), fc.integer(), fc.string()),
      kind: fc.oneof(fc.constant(null), fc.string(), fc.integer()),
      start_ms: fc.oneof(fc.constant(null), fc.double({ noNaN: false }), fc.string()),
      duration_ms: fc.oneof(fc.constant(null), fc.double({ noNaN: false }), fc.string()),
    });
    await fc.assert(
      fc.property(fc.array(wild, { maxLength: 30 }), predArb(1), outputArb, groupArb, (rows, where, output, group) => {
        const p = probe(where, output, group);
        expect(() => evaluate(p, rows as RecordRow[], HAR_SCHEMA)).not.toThrow();
      }),
      { numRuns: 300 },
    );
  });
});
