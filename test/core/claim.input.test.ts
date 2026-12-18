// What a model may be told when it drafts a question from English (roadmap §2.2 #11, the model route of D-87; I-6).
// `buildClaimInput` is the only door: the person's sentence, cleaned and cut, and the schema's own field names, labels and
// approved words. There is no argument through which a record, a cell or a file could enter, and the output depends on
// nothing but those two inputs.
import * as fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { buildClaimInput, cleanEnglish } from '../../packages/core/src/agent/claim';
import type { ClaimField, ClaimInput } from '../../packages/core/src/agent/claim';
import { CLAIM_ENGLISH_MAX_CHARS } from '../../packages/core/src/config';
import { HAR_SCHEMA } from '../../packages/core/src/schemas/har.schema';
import { JIRA_ISSUES_SCHEMA } from '../../packages/core/src/schemas/jira-issues.schema';
import { LINES_SCHEMA } from '../../packages/core/src/schemas/lines.schema';

describe('cleanEnglish', () => {
  it('collapses white space, drops control characters and trims', () => {
    expect(cleanEnglish('  how many\t401s\n\nafter   login?  ')).toBe('how many 401s after login?');
    expect(cleanEnglish('a\u0000b\u001bc\u007fd')).toBe('a b c d');
  });

  it('cuts at the limit, and leaves nothing for an empty sentence', () => {
    expect(cleanEnglish('x'.repeat(CLAIM_ENGLISH_MAX_CHARS + 500))).toHaveLength(CLAIM_ENGLISH_MAX_CHARS);
    expect(cleanEnglish('   \n ')).toBe('');
  });

  it('is idempotent and never longer than the limit', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 2_000 }), (s) => {
        const once = cleanEnglish(s);
        expect(cleanEnglish(once)).toBe(once);
        expect(once.length).toBeLessThanOrEqual(CLAIM_ENGLISH_MAX_CHARS);
        expect([...once].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe('buildClaimInput: the schema half', () => {
  const input = buildClaimInput('how many 401s', HAR_SCHEMA);
  const byWritten = (name: string): ClaimField | undefined => input.fields.find((f) => f.written === name);

  it('names the schema and its source', () => {
    expect(input.schemaId).toBe('har/1');
    expect(input.source).toBe('requests');
    expect(input.english).toBe('how many 401s');
  });

  it('lists every field once, with its label and type, written as the probe language writes it', () => {
    expect(input.fields).toHaveLength(HAR_SCHEMA.fields.length);
    expect(byWritten('status')).toEqual({ written: 'status', label: 'public', type: 'int' });
    expect(byWritten('kind')).toEqual({ written: 'kind', label: 'public', type: 'dict', dict: 'kinds' });
    expect(byWritten('duration_ms')).toEqual({ written: 'duration_ms', label: 'public', type: 'ms' });
    expect(byWritten('header("cookie")')).toEqual({ written: 'header("cookie")', label: 'secret', type: 'opaque' });
    expect(byWritten('has_header("<name>")')).toEqual({ written: 'has_header("<name>")', label: 'public', type: 'int' });
    expect(byWritten('header("<name>")')?.label).toBe('sealed');
    expect(byWritten('query("<name>")')?.label).toBe('sealed');
  });

  it('carries the approved words of each dictionary, as the schema holds them', () => {
    expect(input.dictionaries).toEqual(HAR_SCHEMA.dictionaries);
    expect(input.dictionaries['kinds']).toContain('token_refresh');
  });

  it('works for the other schemas too, and a dictionary field names its dictionary', () => {
    const lines = buildClaimInput('errors from auth', LINES_SCHEMA);
    expect(lines.source).toBe('lines');
    expect(lines.fields.find((f) => f.written === 'level')).toEqual({
      written: 'level',
      label: 'public',
      type: 'dict',
      dict: 'levels',
    });
    const jira = buildClaimInput('open bugs', JIRA_ISSUES_SCHEMA);
    expect(jira.fields.find((f) => f.written === 'custom("<name>")')?.label).toBe('sealed');
  });

  it('copies the dictionaries: changing the input cannot change the schema', () => {
    const copy = buildClaimInput('x', HAR_SCHEMA);
    copy.dictionaries['kinds']?.push('planted');
    copy.fields.length = 0;
    expect(HAR_SCHEMA.dictionaries['kinds']).not.toContain('planted');
    expect(HAR_SCHEMA.fields.length).toBeGreaterThan(0);
  });
});

describe('buildClaimInput: nothing else gets in (I-6)', () => {
  it('has exactly these keys, none of which can carry a record, a cell or a file', () => {
    expectTypeOf<keyof ClaimInput>().toEqualTypeOf<'english' | 'schemaId' | 'source' | 'fields' | 'dictionaries'>();
    expectTypeOf<keyof ClaimField>().toEqualTypeOf<'written' | 'label' | 'type' | 'dict'>();
    expect(Object.keys(buildClaimInput('x', HAR_SCHEMA)).sort()).toEqual(
      ['dictionaries', 'english', 'fields', 'schemaId', 'source'],
    );
  });

  it('two sentences over one schema differ in the sentence alone', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 600 }), fc.string({ maxLength: 600 }), (a, b) => {
        expect({ ...buildClaimInput(a, HAR_SCHEMA), english: '' }).toEqual({ ...buildClaimInput(b, HAR_SCHEMA), english: '' });
      }),
      { numRuns: 200 },
    );
  });

  it('every string in it is the cleaned sentence or a name the schema holds', async () => {
    const allowed = new Set<string>([
      HAR_SCHEMA.id,
      HAR_SCHEMA.source,
      '',
      ...Object.values(HAR_SCHEMA.dictionaries).flat(),
    ]);
    const strings = (v: unknown): string[] =>
      typeof v === 'string'
        ? [v]
        : Array.isArray(v)
          ? v.flatMap(strings)
          : typeof v === 'object' && v !== null
            ? Object.values(v).flatMap(strings)
            : [];
    const fieldWords = new Set(
      HAR_SCHEMA.fields.flatMap((f) => [f.name, f.label, f.type.kind, ...(f.type.kind === 'dict' ? [f.type.dict] : [])]),
    );
    await fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (s) => {
        const input = buildClaimInput(s, HAR_SCHEMA);
        expect(input.english).toBe(cleanEnglish(s));
        for (const str of strings({ ...input, english: '' })) {
          // A written field name is the schema's name, quoted as the language writes it: compare its parts.
          const plain = str.replace(/\("<name>"\)$/, '.*').replace(/\("([^"<>]+)"\)$/, '.$1');
          expect(allowed.has(str) || fieldWords.has(plain), str).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});
