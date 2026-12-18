import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ProbeError } from '../../packages/core/src/errors';
import { withOverrides } from '../../packages/core/src/gate/schema';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import type { Schema } from '../../packages/core/src/types/labels';
import type { RefusalRule, TypedProbe } from '../../packages/core/src/types/probe';
import { HAR, PACK, WORKED, probeOf } from './har-like.schema';
import { edgesArb } from './probe-gen';

const typed = (text: string, schema: Schema = HAR): TypedProbe =>
  typeProbe(probeOf(text, schema.id), parseProbe(text), schema);

function ruleOf(text: string, schema: Schema = HAR): RefusalRule | 'typed' {
  try {
    typed(text, schema);
    return 'typed';
  } catch (e) {
    if (e instanceof ProbeError) return e.rule;
    throw e;
  }
}

const where = (cond: string, ret = 'exists() as bool') => `from requests where ${cond} return ${ret}`;

describe('typeProbe: worked examples (probe-language §5.4)', () => {
  it.each(WORKED.map((w) => [w.n, w]))('example %i has the documented label', (_n, w) => {
    const t = typed(w.text);
    expect(t.resultLabel).toBe(w.label);
    if (w.cost !== undefined) expect(t.costBits).toBe(w.cost);
  });

  it('example 7 has no declassifier (percentile of a Secret-filtered set)', () => {
    expect(typed(WORKED[6]!.text).declassifier).toBe('none');
  });

  it.each(PACK.map((p) => [p.id, p]))('pack probe %s has the label and cost in content.md', (_id, p) => {
    const t = typed(p.text);
    expect(t.resultLabel).toBe(p.label);
    expect(t.costBits).toBe(p.cost);
  });
});

describe('typeProbe: AT-04 and the implicit-flow rule (P-2)', () => {
  it('count() over a Secret filter is Secret and costs ceil(log2(buckets))', async () => {
    await fc.assert(
      fc.property(edgesArb, (edges) => {
        const t = typed(where('req_body == "x"', `count() in buckets [${edges.join(',')}]`));
        expect(t.resultLabel).toBe('secret');
        expect(t.declassifier).toBe('bucketed-count');
        expect(t.costBits).toBe(Math.ceil(Math.log2(edges.length)));
      }),
    );
  });

  it.each([
    ['not (req_body == "x")', 'secret'],
    ['status == 1 or req_body == "x"', 'secret'],
    ['status == 1 and before(header("a") == "b", within 10ms)', 'secret'],
    ['req_body in ["a", "b"]', 'secret'],
    ['"a" == header("x")', 'secret'],
    ['has_header("x") == 1 and status in [1, 2]', 'public'],
    ['query("q") == "x" or status == 1', 'sealed'],
    ['1 == 1', 'public'],
  ])('where %s -> %s', (cond, label) => expect(typed(where(cond)).resultLabel).toBe(label));

  it('group by joins the label of the grouping field', () => {
    const s = withOverrides(HAR, { endpoint: 'secret' });
    const t = typed('from requests group by endpoint in ["login"] return count() in buckets [0, 1, 5]', s);
    expect(t.resultLabel).toBe('secret');
    expect(t.costBits).toBe(2 * 2);
  });

  it('same() joins L(where) and both fields; sealed fields make it sealed', () => {
    expect(typed('from requests return same(first.status, last.status) as bool').resultLabel).toBe('public');
    expect(
      typed('from requests where req_body == "x" return same(first.status, last.status) as bool').resultLabel,
    ).toBe('secret');
    expect(typed('from requests return same(first.query("a"), last.query("a")) as bool').resultLabel).toBe(
      'sealed',
    );
  });

  it('a statistic carries the label of its field and the filter', () => {
    const t = typed(
      'from requests return max(duration_ms) in buckets [0, 10]',
      withOverrides(HAR, { duration_ms: 'secret' }),
    );
    expect(t.resultLabel).toBe('secret');
    expect(t.declassifier).toBe('none');
    expect(typed('from requests return max(duration_ms) in buckets [0, 10]').resultLabel).toBe('public');
  });

  it('pick-dict carries the label of the picked field and the filter', () => {
    expect(typed('from requests return first.kind as dict(kinds)').resultLabel).toBe('public');
    expect(typed('from requests where res_body == "x" return first.kind as dict(kinds)').resultLabel).toBe(
      'secret',
    );
    expect(typed('from requests return last.header("server") as dict(kinds)').resultLabel).toBe('secret');
  });
});

describe('typeProbe: shapes and declassifiers', () => {
  it.each([
    ['from requests return exists() as bool', { kind: 'bool' }, 'exists'],
    ['from requests return count() in buckets [0, 1]', { kind: 'buckets', edges: [0, 1] }, 'bucketed-count'],
    ['from requests return p95(status) in buckets [3]', { kind: 'buckets', edges: [3] }, 'none'],
    ['from requests return same(first.status, last.status) as bool', { kind: 'bool' }, 'same'],
    ['from requests return first.kind as dict(kinds)', { kind: 'dict', dict: 'kinds' }, 'none'],
    [
      'from requests group by kind in ["api", "static"] return exists() as bool',
      { kind: 'grouped', by: 'kind', groups: 3, inner: { kind: 'bool' } },
      'exists',
    ],
  ])('%s', (text, shape, declassifier) => {
    const t = typed(text);
    expect(t.shape).toEqual(shape);
    expect(t.declassifier).toBe(declassifier);
  });

  it('keeps the probe and tree it was given', () => {
    const text = 'from requests return exists() as bool';
    const probe = probeOf(text);
    const ast = parseProbe(text);
    const t = typeProbe(probe, ast, HAR);
    expect(t.probe).toBe(probe);
    expect(t.ast).toBe(ast);
  });
});

describe('typeProbe: refusals', () => {
  it.each([
    [where('foo == 1'), 'unknown-field'],
    [where('status.x == 1'), 'unknown-field'],
    [where('header == "a"'), 'unknown-field'],
    ['from requests return min(nope) in buckets [1]', 'unknown-field'],
    ['from requests group by nope in ["a"] return exists() as bool', 'unknown-field'],
    ['from requests return first.nope as dict(kinds)', 'unknown-field'],
    // ordering needs numbers (opaque, dict and strings are not ordered)
    [where('req_body < "a"'), 'type-error'],
    [where('header("a") >= header("b")'), 'type-error'],
    [where('kind < "api"'), 'type-error'],
    [where('status > "1"'), 'type-error'],
    // literals against dictionary fields must be in the dictionary
    [where('kind == "nope"'), 'type-error'],
    [where('"nope" != kind'), 'type-error'],
    [where('kind in ["api", "nope"]'), 'type-error'],
    // numbers and strings do not compare
    [where('status == "401"'), 'type-error'],
    [where('kind == 1'), 'type-error'],
    [where('status == kind'), 'type-error'],
    [where('duration_ms in ["a"]'), 'type-error'],
    // group by needs a dictionary field and listed dictionary values, each once
    ['from requests group by status in [1] return exists() as bool', 'type-error'],
    ['from requests group by header("a") in ["x"] return exists() as bool', 'type-error'],
    ['from requests group by kind in ["nope"] return exists() as bool', 'type-error'],
    ['from requests group by kind in [1] return exists() as bool', 'type-error'],
    ['from requests group by kind in ["api", "api"] return exists() as bool', 'type-error'],
    // legal aggregate/shape pairs only (D-37 4)
    ['from requests return count() as bool', 'type-error'],
    ['from requests return exists() in buckets [1]', 'type-error'],
    ['from requests return max(status) as bool', 'type-error'],
    ['from requests return p95(req_body) in buckets [1]', 'type-error'],
    ['from requests return p95(kind) in buckets [1]', 'type-error'],
    ['from requests return same(first.status, last.kind) as bool', 'type-error'],
    ['from requests return first.status as dict(kinds)', 'type-error'],
    ['from requests return first.kind as dict(nope)', 'type-error'],
    ['from requests return first.kind as dict(constructor)', 'type-error'],
    ['from requests return first.kind as dict(__proto__)', 'type-error'],
    // the probe must match the schema
    ['from lines return exists() as bool', 'type-error'],
  ])('%s -> %s', (text, rule) => expect(ruleOf(text)).toBe(rule));

  it('refuses a probe written for another schema', () => {
    const text = 'from requests return exists() as bool';
    expect(() => typeProbe(probeOf(text, 'other/1'), parseProbe(text), HAR)).toThrow(ProbeError);
  });

  it('refuses more than 8 groups in a hand-built tree (the parser already stops at 7 listed)', () => {
    const letters = 'abcdefgh'.split('');
    const schema: Schema = { ...HAR, dictionaries: { ...HAR.dictionaries, kinds: letters } };
    const ast = parseProbe('from requests group by kind in ["a"] return exists() as bool');
    const many = {
      ...ast,
      group: { ...ast.group!, values: letters.map((v) => ({ kind: 'str' as const, value: v })) },
    };
    expect(() => typeProbe(probeOf('hand-built'), many, schema)).toThrow(
      expect.objectContaining({ rule: 'too-many-outputs' }),
    );
  });

  it('a refusal detail names the offending text and schema entry', () => {
    expect(() => typed(where('kind == "nope"'))).toThrow(/"nope".*kinds/);
  });
});
