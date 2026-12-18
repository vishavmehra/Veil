// Least-disclosure request (design-doc §8.2, probe-language §9; owner approval 2026-12-18): the data owner asks the asker to
// send a cheaper form of a question instead. The asker's site checks what arrives against its own copy of the schema with
// `acceptRequestedForm` and drops anything else. Pure: probe text and a schema, never a file.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { acceptRequestedForm, assess, lessDisclosing, variantTexts } from '../../packages/core/src/agent/least-disclosure';
import { withOverrides } from '../../packages/core/src/gate/schema';
import { HAR_SCHEMA } from '../../packages/core/src/schemas/har.schema';
import { LINES_SCHEMA } from '../../packages/core/src/schemas/lines.schema';

const SECRET_COUNT = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
const SECRET_EXISTS = 'from requests where header("cookie") == "abc" return exists() as bool';
const SECRET_TWO = 'from requests where header("cookie") == "abc" return count() in buckets [0, 5]';
const PUBLIC_COUNT = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';

describe('acceptRequestedForm', () => {
  it('accepts the form the data owner picks with lessDisclosing, at the price this site computes', () => {
    const picked = lessDisclosing(SECRET_COUNT, HAR_SCHEMA)[0];
    expect(picked).toBeDefined();
    expect(acceptRequestedForm(SECRET_COUNT, picked?.text ?? '', HAR_SCHEMA)).toEqual(assess(picked?.text ?? '', HAR_SCHEMA));
  });

  it('accepts every variant the gate releases at no more than the original price', () => {
    for (const v of variantTexts(SECRET_COUNT)) {
      const got = acceptRequestedForm(SECRET_COUNT, v, HAR_SCHEMA);
      expect(got?.text, v).toBe(v);
      expect(got?.costBits ?? 99, v).toBeLessThanOrEqual(2);
    }
    expect(acceptRequestedForm(SECRET_COUNT, SECRET_TWO, HAR_SCHEMA)?.costBits).toBe(1);
  });

  it('refuses a text that is not a form of the original, even a cheaper valid question', () => {
    expect(acceptRequestedForm(SECRET_COUNT, PUBLIC_COUNT, HAR_SCHEMA)).toBeUndefined(); // free, valid, but another question
    expect(acceptRequestedForm(SECRET_COUNT, SECRET_COUNT, HAR_SCHEMA)).toBeUndefined(); // the original itself
    expect(acceptRequestedForm(SECRET_COUNT, `${SECRET_EXISTS} `, HAR_SCHEMA)).toBeUndefined(); // not byte for byte
    expect(acceptRequestedForm(SECRET_COUNT, 'from requests where header("cookie") == "abd" return exists() as bool', HAR_SCHEMA)).toBeUndefined();
  });

  it('refuses what does not parse, type or pass the release rule', () => {
    expect(acceptRequestedForm(SECRET_COUNT, '', HAR_SCHEMA)).toBeUndefined();
    expect(acceptRequestedForm(SECRET_COUNT, 'return nonsense', HAR_SCHEMA)).toBeUndefined();
    expect(acceptRequestedForm('not a probe', SECRET_EXISTS, HAR_SCHEMA)).toBeUndefined();
    // Under a schema where the original does not type, nothing is accepted for it.
    expect(acceptRequestedForm(SECRET_COUNT, SECRET_EXISTS, LINES_SCHEMA)).toBeUndefined();
  });

  it('prices the form under this site\'s own schema, not the owner\'s', () => {
    // The owner raised `status` to Secret, so on its side the count of 401s costs bits and exists() is cheaper. This site
    // reads the schema as shipped: the original is free here, and the form is accepted at this site's price, 0 bits.
    const raised = withOverrides(HAR_SCHEMA, { status: 'secret' });
    const picked = lessDisclosing(PUBLIC_COUNT, raised)[0];
    expect(picked?.costBits).toBeGreaterThan(0);
    expect(acceptRequestedForm(PUBLIC_COUNT, picked?.text ?? '', HAR_SCHEMA)?.costBits).toBe(0);
  });

  it('is never above the original price and always a variant, for any text and any pick (property)', async () => {
    const edges = fc.uniqueArray(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 6 }).map((xs) => [0, ...xs.sort((a, b) => a - b)]);
    const filter = fc.constantFrom('header("cookie") == "abc"', 'status == 401', 'kind == "api"', 'duration_ms > 100');
    await fc.assert(
      fc.property(filter, edges, fc.string({ maxLength: 80 }), (where, es, junk) => {
        const original = `from requests where ${where} return count() in buckets [${es.join(', ')}]`;
        const base = assess(original, HAR_SCHEMA);
        for (const candidate of [...variantTexts(original), junk]) {
          const got = acceptRequestedForm(original, candidate, HAR_SCHEMA);
          if (got === undefined) continue;
          expect(variantTexts(original)).toContain(candidate);
          expect(base).toBeDefined();
          expect(got.costBits).toBeLessThanOrEqual(base?.costBits ?? -1);
        }
      }),
      { numRuns: 200 },
    );
  });
});
