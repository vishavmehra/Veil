import { describe, expect, it } from 'vitest';
import { valueFitsShape } from '../../packages/core/src/gate/answer-shape';
import { probeSigningText } from '../../packages/core/src/probe/signing';
import type { OutputShape } from '../../packages/core/src/types/probe';

const dicts = { mime: ['none', 'json', 'html'] };

describe('valueFitsShape (backend twin of the evaluator shape check)', () => {
  it('bool takes only booleans', () => {
    const s: OutputShape = { kind: 'bool' };
    expect(valueFitsShape(s, true, dicts)).toBe(true);
    expect(valueFitsShape(s, false, dicts)).toBe(true);
    expect(valueFitsShape(s, 1, dicts)).toBe(false);
    expect(valueFitsShape(s, [true] as unknown as number[], dicts)).toBe(false);
  });

  it('buckets take an integer below the bucket count, nothing else', () => {
    const s: OutputShape = { kind: 'buckets', edges: [0, 1, 5] };
    for (const v of [0, 1, 2]) expect(valueFitsShape(s, v, dicts)).toBe(true);
    for (const v of [3, -1, 1.5, Number.NaN, true]) expect(valueFitsShape(s, v, dicts)).toBe(false);
  });

  it('a bucket shape with no edges or more than eight lets nothing through', () => {
    expect(valueFitsShape({ kind: 'buckets', edges: [] }, 0, dicts)).toBe(false);
    expect(valueFitsShape({ kind: 'buckets', edges: [0, 1, 2, 3, 4, 5, 6, 7, 8] }, 0, dicts)).toBe(false);
  });

  it('dict takes an index inside the dictionary; an unknown dictionary lets nothing through', () => {
    expect(valueFitsShape({ kind: 'dict', dict: 'mime' }, 2, dicts)).toBe(true);
    expect(valueFitsShape({ kind: 'dict', dict: 'mime' }, 3, dicts)).toBe(false);
    expect(valueFitsShape({ kind: 'dict', dict: 'nope' }, 0, dicts)).toBe(false);
    expect(valueFitsShape({ kind: 'dict', dict: 'toString' }, 0, dicts)).toBe(false);
  });

  it('grouped takes exactly one in-range index per group', () => {
    const s: OutputShape = {
      kind: 'grouped',
      by: 'method',
      groups: 3,
      inner: { kind: 'buckets', edges: [0, 1] },
    };
    expect(valueFitsShape(s, [0, 1, 1], dicts)).toBe(true);
    expect(valueFitsShape(s, [0, 1], dicts)).toBe(false);
    expect(valueFitsShape(s, [0, 1, 2], dicts)).toBe(false);
    expect(valueFitsShape(s, 1, dicts)).toBe(false);
    const b: OutputShape = { kind: 'grouped', by: 'method', groups: 2, inner: { kind: 'bool' } };
    expect(valueFitsShape(b, [0, 1], dicts)).toBe(true);
    expect(valueFitsShape(b, [true, false] as unknown as number[], dicts)).toBe(false);
  });
});

describe('probeSigningText', () => {
  it('covers id, text and schemaId only, in canonical order', () => {
    const a = probeSigningText({ id: 'x', text: 't', schemaId: 'har/1' });
    expect(a).toBe('{"id":"x","schemaId":"har/1","text":"t"}');
    const withExtras = { id: 'x', text: 't', schemaId: 'har/1', sender: 's', sig: 'z' };
    expect(probeSigningText(withExtras)).toBe(a);
  });
});
