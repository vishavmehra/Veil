import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { canonicalJson, CanonicalJsonError } from '../../packages/core/src/util/canonical-json';

describe('canonicalJson', () => {
  it('sorts keys at every nesting level and emits no whitespace', () => {
    const value = { b: 1, a: { d: 2, c: [{ z: 1, y: 2 }, 3] }, A: null };
    expect(canonicalJson(value)).toBe('{"A":null,"a":{"c":[{"y":2,"z":1},3],"d":2},"b":1}');
  });

  it('orders keys by UTF-16 code unit, not by code point or locale', () => {
    // U+1F600 is the surrogate pair D83D DE00; U+FF5E is one unit 0xFF5E. Code units: D83D < FF5E.
    expect(canonicalJson({ '～': 1, '\u{1F600}': 2 })).toBe('{"\u{1F600}":2,"～":1}');
    expect(canonicalJson({ a: 1, Z: 2, '10': 3, '2': 4 })).toBe('{"10":3,"2":4,"Z":2,"a":1}');
  });

  it('keeps unicode text as is and escapes only what JSON requires', () => {
    expect(canonicalJson({ k: 'é😀' })).toBe('{"k":"é😀"}');
    expect(canonicalJson({ k: 'a"b\\c\n' })).toBe('{"k":"a\\"b\\\\c\\n"}');
  });

  it('encodes primitives at the top level', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson(5)).toBe('5');
    expect(canonicalJson([])).toBe('[]');
    expect(canonicalJson({})).toBe('{}');
  });

  it('accepts safe integers at the limits and writes -0 as 0', () => {
    expect(canonicalJson(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
    expect(canonicalJson(Number.MIN_SAFE_INTEGER)).toBe('-9007199254740991');
    expect(canonicalJson(-0)).toBe('0');
  });

  it.each([
    ['a float', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['2^53', 2 ** 53],
    ['a bigint', 10n],
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['a Date', new Date(0)],
    ['a Map', new Map()],
    ['a Set', new Set()],
    ['a typed array', new Uint8Array(2)],
    ['a class instance', new (class Foo {})()],
    ['an object with a custom prototype', Object.create({ inherited: 1 })],
  ])('rejects %s', (_name, value) => {
    expect(() => canonicalJson(value)).toThrow();
  });

  it('throws a CanonicalJsonError, so callers can tell it from a bug', () => {
    expect(() => canonicalJson(1.5)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson(new Date(0))).toThrow(CanonicalJsonError);
    expect(new CanonicalJsonError('x').name).toBe('CanonicalJsonError');
  });

  it('rejects the same values when nested', () => {
    expect(() => canonicalJson({ a: [1, { b: 1.5 }] })).toThrow();
    expect(() => canonicalJson({ a: { b: new Date(0) } })).toThrow();
  });

  it('rejects undefined and holes inside arrays', () => {
    expect(() => canonicalJson([1, undefined])).toThrow();
    // eslint-disable-next-line no-sparse-arrays
    expect(() => canonicalJson([1, , 2])).toThrow();
  });

  it('omits object properties whose value is undefined, so absent and undefined sign the same', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });

  it('accepts null-prototype objects', () => {
    const o = Object.create(null) as Record<string, number>;
    o['k'] = 1;
    expect(canonicalJson(o)).toBe('{"k":1}');
  });

  const tree = fc.letrec((self) => ({
    value: fc.oneof(
      { maxDepth: 4 },
      fc.constant(null),
      fc.boolean(),
      fc.string(),
      fc.maxSafeInteger().map((n) => n + 0),
      fc.array(self('value'), { maxLength: 4 }),
      fc.dictionary(fc.stringMatching(/^[a-zA-Z0-9]{0,5}$/), self('value'), { maxKeys: 4 }),
    ),
  })).value;

  it('is independent of key insertion order (property)', async () => {
    const reverse = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reverse);
      if (v !== null && typeof v === 'object') {
        return Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .reverse()
            .map(([k, x]) => [k, reverse(x)]),
        );
      }
      return v;
    };
    await fc.assert(fc.property(tree, (v) => canonicalJson(v) === canonicalJson(reverse(v))));
  });

  it('round-trips through JSON.parse (property)', async () => {
    await fc.assert(
      fc.property(tree, (v) => {
        expect(JSON.parse(canonicalJson(v))).toEqual(v);
      }),
    );
  });

  it('is idempotent: re-encoding the parsed output gives the same bytes (property)', async () => {
    await fc.assert(
      fc.property(tree, (v) => {
        const once = canonicalJson(v);
        expect(canonicalJson(JSON.parse(once))).toBe(once);
      }),
    );
  });
});
