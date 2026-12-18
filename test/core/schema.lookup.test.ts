import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import type { Schema } from '../../packages/core/src/types/labels';

const schema: Schema = {
  id: 'test/1',
  source: 'requests',
  fields: [
    { name: 'status', type: { kind: 'int', min: 0, max: 999 }, label: 'public' },
    { name: 'header.*', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'header.content-type', type: { kind: 'opaque' }, label: 'public' },
  ],
  dictionaries: {},
};

describe('lookupField', () => {
  it('finds exact names', () => expect(lookupField(schema, 'status')?.label).toBe('public'));
  it('prefers exact over wildcard', () =>
    expect(lookupField(schema, 'header.content-type')?.label).toBe('public'));
  it('falls back to the parent wildcard and keeps the asked name', () => {
    const f = lookupField(schema, 'header.cookie');
    expect(f?.label).toBe('secret');
    expect(f?.name).toBe('header.cookie');
  });
  it('returns undefined for unknown fields (fail closed)', () => {
    expect(lookupField(schema, 'nope')).toBeUndefined();
    expect(lookupField(schema, 'query.x')).toBeUndefined();
    expect(lookupField(schema, 'header.')).toBeUndefined();
  });
});
