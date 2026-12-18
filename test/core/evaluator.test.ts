import { describe, expect, it } from 'vitest';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { HAR_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow } from '../../packages/core/src/types/labels';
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
  hasHeader,
  header,
  inList,
  int,
  not,
  or,
  pick,
  probe,
  stat,
  str,
} from '../helpers/typed';

const ev = (p: ReturnType<typeof probe>, rows: RecordRow[]) => evaluate(p, rows, HAR_SCHEMA);
const row = (r: RecordRow): RecordRow => r;

const sample: RecordRow[] = [
  row({ status: 200, kind: 'api', start_ms: 0, duration_ms: 100 }),
  row({ status: 401, kind: 'api', start_ms: 1000, duration_ms: 300 }),
  row({ status: 200, kind: 'token_refresh', start_ms: 2000, duration_ms: 50 }),
  row({ status: 401, kind: 'api', start_ms: 2500, duration_ms: 200 }),
  row({ status: 500, kind: 'api', start_ms: 9000, duration_ms: 900 }),
];

describe('predicates', () => {
  // With edges 0..6 the bucket index of a count is the count itself, so these read as plain counts.
  const exact = [0, 1, 2, 3, 4, 5, 6];

  it('compares numbers and strings', () => {
    const n = (w: Parameters<typeof probe>[0]) => ev(probe(w, buckets(count, exact)), sample);
    expect(ev(probe(cmp('==', field('status'), int(401)), bool(exists)), sample)).toBe(true);
    expect(ev(probe(cmp('==', field('status'), int(404)), bool(exists)), sample)).toBe(false);
    expect(n(cmp('>=', field('status'), int(400)))).toBe(3);
    expect(n(cmp('<', field('status'), int(300)))).toBe(2);
    expect(n(cmp('!=', field('kind'), str('api')))).toBe(1);
    expect(n(cmp('<=', field('duration_ms'), int(100)))).toBe(2);
    expect(n(cmp('>', field('duration_ms'), int(100)))).toBe(3);
  });

  it('supports in, and, or, not', () => {
    const p = (w: Parameters<typeof probe>[0]) => ev(probe(w, buckets(count, exact)), sample);
    expect(p(inList(field('status'), [int(200), int(500)]))).toBe(3);
    expect(p(and(cmp('==', field('kind'), str('api')), cmp('==', field('status'), int(401))))).toBe(2);
    expect(p(or(cmp('==', field('status'), int(500)), cmp('==', field('kind'), str('token_refresh'))))).toBe(2);
    expect(p(not(cmp('==', field('kind'), str('api'))))).toBe(1);
  });

  it('treats a missing value as never equal, ordered or in a list, and always different (probe-language §3.4)', () => {
    const rows = [row({ status: null, start_ms: 0 }), row({ start_ms: 1 })];
    const n = (w: Parameters<typeof probe>[0]) => ev(probe(w, buckets(count, [0, 1, 2])), rows);
    expect(n(cmp('==', field('status'), int(0)))).toBe(0);
    expect(n(cmp('<', field('status'), int(5)))).toBe(0);
    expect(n(cmp('>=', field('status'), int(0)))).toBe(0);
    expect(n(cmp('!=', field('status'), int(0)))).toBe(2);
    expect(n(inList(field('status'), [int(0)]))).toBe(0);
  });

  it('does not throw on a type mismatch; equality is false and ordering is false', () => {
    const rows = [row({ status: 200, start_ms: 0 })];
    const n = (w: Parameters<typeof probe>[0]) => ev(probe(w, buckets(count, [0, 1])), rows);
    expect(n(cmp('==', field('status'), str('200')))).toBe(0);
    expect(n(cmp('!=', field('status'), str('200')))).toBe(1);
    expect(n(cmp('<', field('status'), str('300')))).toBe(0);
  });

  it('derives has_header.x from header.x unless the row carries the key', () => {
    const rows = [
      row({ 'header.authorization': 'Bearer x', start_ms: 0 }),
      row({ 'header.authorization': null, start_ms: 1 }),
      row({ start_ms: 2 }),
      row({ 'has_header.authorization': 1, start_ms: 3 }),
    ];
    const w = cmp('==', hasHeader('Authorization'), int(1));
    expect(ev(probe(w, buckets(count, [0, 1, 2, 3])), rows)).toBe(2);
    const none = cmp('==', hasHeader('Authorization'), int(0));
    expect(ev(probe(none, buckets(count, [0, 1, 2, 3])), rows)).toBe(2);
  });

  it('compares two fields of one record (opaque equality)', () => {
    const rows = [
      row({ 'header.cookie': 'a', 'header.set-cookie': 'b', start_ms: 0 }),
      row({ 'header.cookie': 'a', 'header.set-cookie': 'a', start_ms: 1 }),
    ];
    const w = cmp('!=', header('set-cookie'), header('cookie'));
    expect(ev(probe(w, buckets(count, [0, 1, 2])), rows)).toBe(1);
  });
});

describe('sequence conditions', () => {
  const rows: RecordRow[] = [
    row({ status: 200, kind: 'token_refresh', start_ms: 0 }),
    row({ status: 401, kind: 'api', start_ms: 500 }),
    row({ status: 401, kind: 'api', start_ms: 2000 }), // exactly 2000 ms after the refresh: inside the window
    row({ status: 401, kind: 'api', start_ms: 2001 }), // 2001 ms: outside
    row({ status: 200, kind: 'token_refresh', start_ms: 10_000 }),
  ];
  const refresh = cmp('==', field('kind'), str('token_refresh'));
  const is401 = cmp('==', field('status'), int(401));
  const n = (w: Parameters<typeof probe>[0]) => ev(probe(w, buckets(count, [0, 1, 2, 3, 4, 5])), rows);

  it('after(P, within n): some record satisfying P started 0 < n ms before this one', () => {
    expect(n(and(is401, after(refresh, 2000)))).toBe(2);
    expect(n(and(is401, after(refresh, 499)))).toBe(0);
  });

  it('before(P, within n) is the mirror image', () => {
    expect(n(and(cmp('==', field('kind'), str('token_refresh')), before(is401, 600)))).toBe(1);
    expect(n(and(cmp('==', field('kind'), str('token_refresh')), before(is401, 100)))).toBe(0);
  });

  it('negates a sequence condition (the "long after" probe)', () => {
    expect(n(and(is401, not(after(refresh, 2000))))).toBe(1);
  });

  it('never counts the record itself or a record with the same start time', () => {
    const same = [row({ kind: 'token_refresh', status: 401, start_ms: 7 }), row({ kind: 'token_refresh', status: 401, start_ms: 7 })];
    const both = and(is401, after(refresh, 1000));
    expect(ev(probe(both, bool(exists)), same)).toBe(false);
    expect(ev(probe(and(is401, before(refresh, 1000)), bool(exists)), same)).toBe(false);
  });

  it('ignores a record without a start time (it takes part in no window)', () => {
    const odd = [row({ kind: 'token_refresh', start_ms: null }), row({ status: 401, start_ms: 100 })];
    expect(ev(probe(and(is401, after(refresh, 1000)), bool(exists)), odd)).toBe(false);
  });

  it('sorts by start time before looking, whatever order the rows arrive in', () => {
    const shuffled = [rows[3], rows[0], rows[4], rows[2], rows[1]] as RecordRow[];
    expect(ev(probe(and(is401, after(refresh, 2000)), buckets(count, [0, 1, 2, 3])), shuffled)).toBe(2);
  });
});

describe('aggregates and buckets', () => {
  const edges = [0, 1, 5, 20];
  const countOf = (n: number): RecordRow[] => Array.from({ length: n }, (_, i) => row({ status: 401, start_ms: i }));
  const b = (rows: RecordRow[]) => ev(probe(undefined, buckets(count, edges)), rows);

  it('maps a count to the largest bucket whose edge is <= the count', () => {
    expect([0, 1, 4, 5, 19, 20, 400].map((n) => b(countOf(n)))).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });

  it('maps values below the first edge to bucket 0 (D-30)', () => {
    expect(ev(probe(undefined, buckets(count, [5, 10])), countOf(3))).toBe(0);
    expect(ev(probe(undefined, buckets(count, [5, 10])), countOf(7))).toBe(0);
    expect(ev(probe(undefined, buckets(count, [5, 10])), countOf(12))).toBe(1);
  });

  it('computes min, max, p50 and p95 by nearest rank', () => {
    const rows = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((d, i) => row({ duration_ms: d, start_ms: i }));
    const e = [0, 15, 45, 55, 85, 95, 100];
    const at = (fn: 'min' | 'max' | 'p50' | 'p95') => ev(probe(undefined, buckets(stat(fn, field('duration_ms')), e)), rows);
    expect(at('min')).toBe(0); // 10 is below 15
    expect(at('max')).toBe(6); // 100
    expect(at('p50')).toBe(2); // rank ceil(10 * 0.50) = 5 -> 50, which is >= 45 and < 55
    expect(at('p95')).toBe(6); // rank ceil(10 * 0.95) = 10 -> 100
  });

  it('p95 of 20 values is the 19th, p50 of 3 values is the 2nd', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => row({ duration_ms: i + 1, start_ms: i }));
    const e = Array.from({ length: 8 }, (_, i) => i * 3 + 1); // 1,4,7,...,22
    const p95 = ev(probe(undefined, buckets(stat('p95', field('duration_ms')), e)), twenty); // value 19 -> edge 19 -> index 6
    expect(p95).toBe(6);
    const three = [1, 5, 9].map((d, i) => row({ duration_ms: d, start_ms: i }));
    expect(ev(probe(undefined, buckets(stat('p50', field('duration_ms')), [0, 5, 6])), three)).toBe(1);
  });

  it('maps the statistic of an empty set, and of a set with no values, to bucket 0 (D-30)', () => {
    const p = probe(cmp('==', field('status'), int(999)), buckets(stat('max', field('duration_ms')), [0, 1, 5]));
    expect(ev(p, sample)).toBe(0);
    const nulls = [row({ duration_ms: null, start_ms: 0 })];
    expect(ev(probe(undefined, buckets(stat('p95', field('duration_ms')), [0, 1, 5])), nulls)).toBe(0);
    expect(ev(probe(undefined, buckets(count, [0, 1, 5])), [])).toBe(0);
  });

  it('answers exists as a boolean and handles no rows', () => {
    expect(ev(probe(cmp('==', field('status'), int(500)), bool(exists)), sample)).toBe(true);
    expect(ev(probe(undefined, bool(exists)), [])).toBe(false);
  });
});

describe('same and pick', () => {
  const rows: RecordRow[] = [
    row({ kind: 'api', 'header.cookie': 'c0', status: 200, start_ms: 0 }),
    row({ kind: 'static', 'header.cookie': null, status: 200, start_ms: 100 }),
    row({ kind: 'api', 'header.cookie': 'c0', status: 200, start_ms: 200 }),
  ];
  const sameCookie = { kind: 'same', a: pick('first', header('cookie')), b: pick('last', header('cookie')) } as const;

  it('compares the first and last matching records', () => {
    const w = cmp('==', field('kind'), str('api'));
    expect(ev(probe(w, sameCookie), rows)).toBe(true);
    const changed = [...rows, row({ kind: 'api', 'header.cookie': 'c1', start_ms: 300 })];
    expect(ev(probe(w, sameCookie), changed)).toBe(false);
  });

  it('is false when a value is missing, or when nothing matches (null-safe)', () => {
    expect(ev(probe(cmp('==', field('kind'), str('static')), sameCookie), rows)).toBe(false); // null cookie
    expect(ev(probe(cmp('==', field('kind'), str('nope')), sameCookie), rows)).toBe(false);
  });

  it('first and last follow start time, not input order', () => {
    const shuffled = [rows[2], rows[0], rows[1]] as RecordRow[];
    const out = { kind: 'pick-dict', picked: pick('first', field('kind')), dict: 'kinds' } as const;
    expect(ev(probe(undefined, out), shuffled)).toBe(HAR_SCHEMA.dictionaries.kinds?.indexOf('api'));
  });

  it('pick-dict returns the dictionary index, 0 for no match or a value outside the dictionary', () => {
    const kinds = HAR_SCHEMA.dictionaries.kinds ?? [];
    const out = (which: 'first' | 'last') => ({ kind: 'pick-dict', picked: pick(which, field('kind')), dict: 'kinds' }) as const;
    expect(ev(probe(undefined, out('last')), rows)).toBe(kinds.indexOf('api'));
    expect(ev(probe(cmp('==', field('kind'), str('static')), out('first')), rows)).toBe(kinds.indexOf('static'));
    expect(ev(probe(cmp('==', field('kind'), str('nope')), out('first')), rows)).toBe(0);
    expect(ev(probe(undefined, out('first')), [row({ kind: 'not-a-kind', start_ms: 0 })])).toBe(0);
    expect(ev(probe(undefined, out('first')), [row({ kind: null, start_ms: 0 })])).toBe(0);
    expect(ev(probe(undefined, out('first')), [])).toBe(0);
  });
});

describe('group by', () => {
  const rows: RecordRow[] = [
    row({ kind: 'login', status: 401, start_ms: 0 }),
    row({ kind: 'api', status: 401, start_ms: 1 }),
    row({ kind: 'api', status: 401, start_ms: 2 }),
    row({ kind: 'api', status: 200, start_ms: 3 }),
    row({ kind: 'static', status: 401, start_ms: 4 }), // not listed: "other"
    row({ kind: null, status: 401, start_ms: 5 }), // missing: "other"
  ];
  const group = { by: field('kind'), values: [str('login'), str('api'), str('token_refresh')] };

  it('answers one index per listed group, in order, then "other"', () => {
    const p = probe(cmp('==', field('status'), int(401)), buckets(count, [0, 1, 2]), group);
    // Counts: login 1, api 2, token_refresh 0, other 2 (an unlisted kind and a missing one). Edges 0..2: index = count.
    expect(ev(p, rows)).toEqual([1, 2, 0, 2]);
  });

  it('maps an empty group to bucket 0 and always returns listed + 1 entries', () => {
    const p = probe(cmp('==', field('status'), int(999)), buckets(count, [0, 1, 2]), group);
    expect(ev(p, rows)).toEqual([0, 0, 0, 0]);
  });

  it('turns per-group booleans into 0 and 1', () => {
    const p = probe(cmp('==', field('status'), int(401)), bool(exists), group);
    expect(ev(p, rows)).toEqual([1, 1, 0, 1]);
  });
});

describe('purity', () => {
  it('does not modify its input rows', () => {
    const rows = [row({ status: 401, start_ms: 5 }), row({ status: 200, start_ms: 1 })];
    const copy = structuredClone(rows);
    ev(probe(undefined, bool(exists)), rows);
    expect(rows).toEqual(copy);
  });

  it('is deterministic', () => {
    const p = probe(cmp('==', field('status'), int(401)), buckets(count, [0, 1, 5]));
    expect(ev(p, sample)).toBe(ev(p, sample));
  });
});
