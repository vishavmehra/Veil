import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_IN_LIST, MAX_WITHIN_MS } from '../../packages/core/src/config';
import { ProbeError } from '../../packages/core/src/errors';
import type { Ast } from '../../packages/core/src/probe/ast';
import { parseProbe } from '../../packages/core/src/probe/parser';
import type { RefusalRule } from '../../packages/core/src/types/probe';
import { PACK, WORKED } from './har-like.schema';
import { invalidText, printProbe, validAst } from './probe-gen';

const RULES: RefusalRule[] = [
  'parse-error',
  'unknown-field',
  'no-output-shape',
  'too-many-outputs',
  'sealed-dependency',
  'no-declassifier',
  'budget-exceeded',
  'bad-signature',
  'rate-limit',
  'type-error',
];

function ruleOf(text: string): RefusalRule | 'accepted' {
  try {
    parseProbe(text);
    return 'accepted';
  } catch (e) {
    if (e instanceof ProbeError) return e.rule;
    throw e;
  }
}

const P = 'from requests where ';
const R = ' return exists() as bool';

describe('parseProbe: documented probes', () => {
  it.each(WORKED.map((w) => [w.n, w.text]))('worked example %i parses', (_n, text) => {
    expect(() => parseProbe(text)).not.toThrow();
  });

  it('worked example 11 is refused no-output-shape', () => {
    expect(ruleOf('from requests return header("authorization")')).toBe('no-output-shape');
  });

  it.each(PACK.map((p) => [p.id, p.text]))('pack probe %s parses', (_id, text) => {
    expect(() => parseProbe(text)).not.toThrow();
  });
});

describe('parseProbe: syntax tree', () => {
  it('builds the tree for worked example 1', () => {
    expect(parseProbe(WORKED[0]!.text)).toEqual<Ast>({
      source: 'requests',
      where: {
        kind: 'cmp',
        op: '==',
        left: { kind: 'field', form: 'path', schemaName: 'status' },
        right: { kind: 'int', value: 401 },
      },
      output: { kind: 'agg-buckets', agg: { kind: 'count' }, edges: [0, 1, 5, 20] },
    });
  });

  it('resolves header/query/has_header to lower-cased schema names (D-37)', () => {
    const ast = parseProbe(`${P}header("Set-Cookie") == query("X") and has_header("Authorization") == 1${R}`);
    expect(ast.where).toEqual({
      kind: 'and',
      parts: [
        {
          kind: 'cmp',
          op: '==',
          left: { kind: 'field', form: 'header', schemaName: 'header.set-cookie' },
          right: { kind: 'field', form: 'query', schemaName: 'query.x' },
        },
        {
          kind: 'cmp',
          op: '==',
          left: { kind: 'field', form: 'has_header', schemaName: 'has_header.authorization' },
          right: { kind: 'int', value: 1 },
        },
      ],
    });
  });

  it('reads dotted paths', () => {
    const ast = parseProbe(`${P}a.b.c == "x"${R}`);
    expect(ast.where).toMatchObject({
      left: { form: 'path', schemaName: 'a.b.c' },
      right: { kind: 'str', value: 'x' },
    });
  });

  it('gives "and" precedence over "or", "not" over both; parentheses group', () => {
    const a = {
      kind: 'cmp',
      op: '==',
      left: { kind: 'field', form: 'path', schemaName: 'a' },
      right: { kind: 'int', value: 1 },
    };
    const b = { ...a, left: { ...a.left, schemaName: 'b' } };
    const c = { ...a, left: { ...a.left, schemaName: 'c' } };
    expect(parseProbe(`${P}a == 1 or b == 1 and c == 1${R}`).where).toEqual({
      kind: 'or',
      parts: [a, { kind: 'and', parts: [b, c] }],
    });
    expect(parseProbe(`${P}(a == 1 or b == 1) and not c == 1${R}`).where).toEqual({
      kind: 'and',
      parts: [
        { kind: 'or', parts: [a, b] },
        { kind: 'not', inner: c },
      ],
    });
  });

  it('reads in-lists, windows, groups, same and pick-dict', () => {
    const ast = parseProbe(
      'from lines where status in [1, 2] and before(kind == "x", within 2000 ms) group by endpoint in ["login"] return same(first.status, last.header("a")) as bool',
    );
    expect(ast.source).toBe('lines');
    expect(ast.where).toMatchObject({
      parts: [
        {
          kind: 'in',
          values: [
            { kind: 'int', value: 1 },
            { kind: 'int', value: 2 },
          ],
        },
        { kind: 'window', dir: 'before', withinMs: 2000 },
      ],
    });
    expect(ast.group).toEqual({
      by: { kind: 'field', form: 'path', schemaName: 'endpoint' },
      values: [{ kind: 'str', value: 'login' }],
    });
    expect(ast.output).toEqual({
      kind: 'same',
      a: { pick: 'first', field: { kind: 'field', form: 'path', schemaName: 'status' } },
      b: { pick: 'last', field: { kind: 'field', form: 'header', schemaName: 'header.a' } },
    });
    expect(parseProbe('from requests return last.kind as dict(kinds)').output).toEqual({
      kind: 'pick-dict',
      picked: { pick: 'last', field: { kind: 'field', form: 'path', schemaName: 'kind' } },
      dict: 'kinds',
    });
    expect(parseProbe('from requests return p50(duration_ms) in buckets [7]').output).toEqual({
      kind: 'agg-buckets',
      agg: { kind: 'stat', fn: 'p50', field: { kind: 'field', form: 'path', schemaName: 'duration_ms' } },
      edges: [7],
    });
  });
});

describe('parseProbe: refusals', () => {
  it.each([
    ['from requests where status == 1', 'no-output-shape'],
    ['from requests return count()', 'no-output-shape'],
    ['from requests return count() as dict(kinds)', 'no-output-shape'],
    ['from requests return count() in [1]', 'no-output-shape'],
    ['from requests return first.status as bool', 'no-output-shape'],
    ['from requests return first.status', 'no-output-shape'],
    ['from requests return same(first.a, last.a)', 'no-output-shape'],
    ['from requests return status', 'no-output-shape'],
    ['from requests return 1', 'no-output-shape'],
    ['', 'parse-error'],
    ['requests return exists() as bool', 'parse-error'],
    ['from tables return exists() as bool', 'parse-error'],
    ['from requests where return exists() as bool', 'parse-error'],
    ['from requests return exists() as bool extra', 'parse-error'],
    ['from requests where a contains "x" return exists() as bool', 'parse-error'],
    ['from requests where a = 1 return exists() as bool', 'parse-error'],
    ['from requests where a == 1 == 2 return exists() as bool', 'parse-error'],
    ['from requests where (a == 1 return exists() as bool', 'parse-error'],
    ['from requests where cookie("x") == 1 return exists() as bool', 'parse-error'],
    ['from requests where header(x) == 1 return exists() as bool', 'parse-error'],
    ['from requests where after(a == 1, 2000ms) return exists() as bool', 'parse-error'],
    ['from requests where after(a == 1, within 2000) return exists() as bool', 'parse-error'],
    ['from requests return count() in buckets []', 'parse-error'],
    ['from requests return count() in buckets ["a"]', 'parse-error'],
    ['from requests group by kind return count() in buckets [1]', 'parse-error'],
    ['from requests return count(status) in buckets [1]', 'parse-error'],
    ['from requests return first.status as dict("kinds")', 'parse-error'],
  ])('%j -> %s', (text, rule) => expect(ruleOf(text)).toBe(rule));

  it('bucket edges: 1..8 strictly increasing, else type-error (D-37 5)', () => {
    expect(ruleOf('from requests return count() in buckets [0,1,2,3,4,5,6,7]')).toBe('accepted');
    expect(ruleOf('from requests return count() in buckets [0,1,2,3,4,5,6,7,8]')).toBe('type-error');
    expect(ruleOf('from requests return count() in buckets [5, 1]')).toBe('type-error');
    expect(ruleOf('from requests return count() in buckets [1, 1]')).toBe('type-error');
  });

  it('group lists at most 7 values, else too-many-outputs', () => {
    const vals = (n: number) => Array.from({ length: n }, (_, i) => `"v${i}"`).join(',');
    expect(ruleOf(`from requests group by kind in [${vals(7)}] return exists() as bool`)).toBe('accepted');
    expect(ruleOf(`from requests group by kind in [${vals(8)}] return exists() as bool`)).toBe(
      'too-many-outputs',
    );
  });

  it('in-lists hold at most MAX_IN_LIST values', () => {
    const vals = (n: number) => Array.from({ length: n }, (_, i) => String(i)).join(',');
    expect(ruleOf(`${P}status in [${vals(MAX_IN_LIST)}]${R}`)).toBe('accepted');
    expect(ruleOf(`${P}status in [${vals(MAX_IN_LIST + 1)}]${R}`)).toBe('parse-error');
  });

  it('windows reach at most MAX_WITHIN_MS', () => {
    expect(ruleOf(`${P}after(a == 1, within ${MAX_WITHIN_MS}ms)${R}`)).toBe('accepted');
    expect(ruleOf(`${P}after(a == 1, within ${MAX_WITHIN_MS + 1}ms)${R}`)).toBe('parse-error');
  });

  it('caps predicate nesting at MAX_PREDICATE_DEPTH (6)', () => {
    expect(ruleOf(`${P}${'not '.repeat(5)}a == 1${R}`)).toBe('accepted');
    expect(ruleOf(`${P}${'not '.repeat(6)}a == 1${R}`)).toBe('parse-error');
    expect(ruleOf(`${P}${'('.repeat(5)}a == 1${')'.repeat(5)}${R}`)).toBe('accepted');
    expect(ruleOf(`${P}${'('.repeat(6)}a == 1${')'.repeat(6)}${R}`)).toBe('parse-error');
    // Deep input fails closed without exhausting the stack.
    expect(ruleOf(`${P}${'('.repeat(900)}a == 1${')'.repeat(900)}${R}`)).toBe('parse-error');
  });
});

describe('AT-03: generated probes', () => {
  it('accepts 200 generated valid probes and rebuilds the same tree', async () => {
    await fc.assert(
      fc.property(validAst, (ast) => {
        expect(parseProbe(printProbe(ast))).toEqual(ast);
      }),
      { numRuns: 200 },
    );
  });

  it('rejects 200 generated invalid strings, each with a refusal rule', async () => {
    await fc.assert(
      fc.property(invalidText, (text) => {
        const rule = ruleOf(text);
        expect(rule).not.toBe('accepted');
        expect(RULES).toContain(rule);
      }),
      { numRuns: 200 },
    );
  });
});
