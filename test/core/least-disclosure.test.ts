// Least disclosure (roadmap §2.2 #11): among forms of the same question, which releases the least? Everything here
// prices texts with the gate's own typer, cost formula and release rule, so the tests also check that the numbers are
// the gate's numbers, not a second opinion.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import demoJson from '../../packs/demo.pack.json';
import {
  assess,
  chooseLeast,
  lessDisclosing,
  rankByDisclosure,
  variantTexts,
  type DisclosureOption,
} from '../../packages/core/src/agent/least-disclosure';
import type { Pack } from '../../packages/core/src/agent/packs';
import { bitsFor, countOutputs } from '../../packages/core/src/probe/cost';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { HAR_SCHEMA } from '../../packages/core/src/schemas/har.schema';
import { LINES_SCHEMA } from '../../packages/core/src/schemas/lines.schema';

const PUBLIC_COUNT = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';
// A Secret filter (the cookie header's value) makes the whole result Secret, so each possible answer costs bits.
const SECRET_COUNT = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
const SECRET_EXISTS = 'from requests where header("cookie") == "abc" return exists() as bool';
const SEALED = 'from requests where header("x-trace") == "abc" return exists() as bool';

const gateCost = (text: string): number => {
  const probe = { id: '', text, schemaId: HAR_SCHEMA.id, sender: '', sig: '' };
  return typeProbe(probe, parseProbe(text), HAR_SCHEMA).costBits;
};

describe('assess', () => {
  it('reports the gate cost, the number of possible answers and the label', () => {
    expect(assess(PUBLIC_COUNT, HAR_SCHEMA)).toEqual({ text: PUBLIC_COUNT, costBits: 0, outputs: 4, label: 'public' });
    expect(assess(SECRET_COUNT, HAR_SCHEMA)).toEqual({ text: SECRET_COUNT, costBits: 2, outputs: 4, label: 'secret' });
    expect(assess(SECRET_EXISTS, HAR_SCHEMA)).toEqual({ text: SECRET_EXISTS, costBits: 1, outputs: 2, label: 'secret' });
  });

  it('is undefined for a text the gate would not release', () => {
    expect(assess(SEALED, HAR_SCHEMA)).toBeUndefined(); // Sealed is always refused
    expect(assess('from requests return first.header("cookie") as dict(kinds)', HAR_SCHEMA)).toBeUndefined(); // no declassifier
    expect(assess('return nonsense', HAR_SCHEMA)).toBeUndefined();
    expect(assess('', HAR_SCHEMA)).toBeUndefined();
  });

  it('uses the schema it is given', () => {
    expect(assess('from lines where level == "error" return count() in buckets [0, 1]', LINES_SCHEMA)?.outputs).toBe(2);
    expect(assess('from lines where level == "error" return count() in buckets [0, 1]', HAR_SCHEMA)).toBeUndefined();
  });
});

describe('rankByDisclosure and chooseLeast', () => {
  const opt = (text: string, costBits: number, outputs: number): DisclosureOption => ({ text, costBits, outputs, label: 'secret' });

  it('orders by bits, then by possible answers, then by length, and does not change its input', () => {
    const input = [opt('bbb', 2, 4), opt('aa', 1, 4), opt('c', 1, 2), opt('dd', 1, 2)];
    const ranked = rankByDisclosure(input);
    expect(ranked.map((o) => o.text)).toEqual(['c', 'dd', 'aa', 'bbb']);
    expect(input.map((o) => o.text)).toEqual(['bbb', 'aa', 'c', 'dd']);
  });

  it('chooses the form that costs the fewest bits and skips what would be refused', () => {
    const best = chooseLeast([SEALED, SECRET_COUNT, SECRET_EXISTS, 'junk'], HAR_SCHEMA);
    expect(best?.text).toBe(SECRET_EXISTS);
    expect(chooseLeast([SEALED, 'junk'], HAR_SCHEMA)).toBeUndefined();
    expect(chooseLeast([], HAR_SCHEMA)).toBeUndefined();
  });

  it('chooses a free pack probe with the fewest answers when the pack offers several', () => {
    const pack = demoJson as unknown as Pack;
    const best = chooseLeast(
      pack.probes.map((p) => p.text),
      HAR_SCHEMA,
    );
    expect(best?.costBits).toBe(0);
    expect(best?.outputs).toBe(2);
  });
});

describe('variantTexts', () => {
  it('offers exists() and every coarser edge list for a count', () => {
    const texts = variantTexts(SECRET_COUNT);
    expect(texts).toContain('from requests where header("cookie") == "abc" return exists() as bool');
    expect(texts).toContain('from requests where header("cookie") == "abc" return count() in buckets [0, 1]');
    expect(texts).toContain('from requests where header("cookie") == "abc" return count() in buckets [0, 5, 20]');
    expect(texts).not.toContain(SECRET_COUNT);
    expect(new Set(texts).size).toBe(texts.length);
    // 3 edges after the first: 2^3 - 2 proper non-empty subsets, plus exists().
    expect(texts).toHaveLength(7);
  });

  it('keeps the first edge, so the lowest bucket means what it meant', () => {
    for (const text of variantTexts(SECRET_COUNT)) {
      if (text.includes('buckets')) expect(text).toMatch(/buckets \[0[,\]]/);
    }
  });

  it('leaves the question part of the text alone, including a group', () => {
    const grouped =
      'from requests where header("cookie") == "abc" group by kind in ["api", "login"] return count() in buckets [0, 1, 5]';
    for (const text of variantTexts(grouped)) {
      expect(text.startsWith('from requests where header("cookie") == "abc" group by kind in ["api", "login"] return ')).toBe(true);
    }
  });

  it('offers nothing for forms that cannot be made smaller', () => {
    expect(variantTexts(SECRET_EXISTS)).toEqual([]);
    expect(variantTexts('from requests return same(first.header("cookie"), last.header("cookie")) as bool')).toEqual([]);
    expect(variantTexts('from requests where status == 401 return count() in buckets [0, 5]')).toEqual(['from requests where status == 401 return exists() as bool']);
    expect(variantTexts('not a probe')).toEqual([]);
  });

  it('does not offer exists() for a statistic, only coarser edges', () => {
    const texts = variantTexts('from requests where status == 401 return max(duration_ms) in buckets [0, 100, 500]');
    expect(texts.some((t) => t.includes('exists'))).toBe(false);
    expect(texts).toContain('from requests where status == 401 return max(duration_ms) in buckets [0, 100]');
  });
});

describe('lessDisclosing', () => {
  it('proposes forms that cost fewer bits, cheapest first', () => {
    const less = lessDisclosing(SECRET_COUNT, HAR_SCHEMA);
    expect(less.map((o) => o.text)).toEqual([SECRET_EXISTS]);
    expect(less[0]?.costBits).toBe(1);
  });

  it('shows one form per price and number of answers, so the list is short', () => {
    const edges = '[0, 1, 5, 20, 50, 100, 200, 500]';
    const text = `from requests where header("cookie") == "abc" return count() in buckets ${edges}`;
    const less = lessDisclosing(text, HAR_SCHEMA);
    const keys = less.map((o) => `${o.costBits}/${o.outputs}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(less.length).toBeLessThanOrEqual(3);
    expect(less.every((o) => o.costBits < 3)).toBe(true);
    expect(less[0]?.text).toBe(SECRET_EXISTS);
  });

  it('proposes nothing when the question is already free, refused or unreadable', () => {
    expect(lessDisclosing(PUBLIC_COUNT, HAR_SCHEMA)).toEqual([]);
    expect(lessDisclosing(SECRET_EXISTS, HAR_SCHEMA)).toEqual([]);
    expect(lessDisclosing(SEALED, HAR_SCHEMA)).toEqual([]);
    expect(lessDisclosing('', HAR_SCHEMA)).toEqual([]);
  });

  it('reports the gate cost for every proposal (the numbers are the gate numbers)', () => {
    const text = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20, 50, 100]';
    for (const o of lessDisclosing(text, HAR_SCHEMA)) {
      expect(o.costBits).toBe(gateCost(o.text));
      expect(o.label).toBe('secret');
    }
  });

  it('holds for any bucket edges: cheaper than the original, cheapest first, cost at least log2 of the answers', async () => {
    const edges = fc
      .uniqueArray(fc.integer({ min: 1, max: 5000 }), { minLength: 1, maxLength: 7 })
      .map((xs) => [0, ...[...xs].sort((a, b) => a - b)]);
    await fc.assert(
      fc.property(edges, (es) => {
        const text = `from requests where header("cookie") == "abc" return count() in buckets [${es.join(', ')}]`;
        const base = assess(text, HAR_SCHEMA);
        const less = lessDisclosing(text, HAR_SCHEMA);
        if (base === undefined) return false;
        for (const [i, o] of less.entries()) {
          if (o.costBits >= base.costBits) return false;
          if (o.costBits < bitsFor(o.outputs)) return false; // P-5: never below log2 of the possible answers
          if (i > 0 && (less[i - 1]?.costBits ?? 0) > o.costBits) return false;
          const typed = typeProbe({ id: '', text: o.text, schemaId: HAR_SCHEMA.id, sender: '', sig: '' }, parseProbe(o.text), HAR_SCHEMA);
          if (countOutputs(typed.shape, HAR_SCHEMA.dictionaries) !== o.outputs) return false;
        }
        // Above 1 bit there is always a cheaper form: exists() costs 1 bit.
        return less.length <= 3 && (base.costBits < 2 || less.length > 0);
      }),
    );
  });

  it('decides from text and schema only (a data-free signature)', () => {
    expect(assess.length).toBe(2);
    expect(lessDisclosing.length).toBeLessThanOrEqual(3);
    expect(variantTexts.length).toBe(1);
  });
});
