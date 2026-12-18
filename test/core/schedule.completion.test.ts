// P2 evidence-backed completion (docs/plans/p2-evidence-completion.md): the pure rules. A completion is a log leaf whose date is
// a whole UTC day inside a fixed window after the plan's own day, so the date the customer can learn has a bounded number of
// values and the charge can be the log2 of that number (technical-doc §5.2, design-doc §10.2).
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  COMPLETION_WINDOW_DAYS,
  COST_BOUND_BITS,
  COST_COMPLETION_BITS,
  DEFAULT_TICKET_BUDGET_BITS,
  LADDER_DAYS,
} from '../../packages/core/src/config';
import {
  checkCompletionLeaf,
  completionDigestText,
  completionLeafFields,
  completionSourceId,
  dayStart,
} from '../../packages/core/src/schedule/completion';
import type { Leaf } from '../../packages/core/src/types/log';

const DAY = 86_400_000;
const LIMIT = 2n ** 248n;
const sha248 = (s: string): bigint => {
  let h = 7n;
  for (const ch of s) h = (h * 1_000_003n + BigInt(ch.codePointAt(0) ?? 0)) % LIMIT;
  return h;
};

const REF = '123456789012345678901234567890';
const ACTOR = '4242';
const PLAN = Date.UTC(2026, 11, 14, 10, 30, 0); // the day the plan was taken
const PLAN_DAY = dayStart(PLAN);
const HEAD_AT = Date.UTC(2028, 0, 1, 0, 0, 0); // a head signed long after the whole window, so it never limits these cases

const leafOn = (day: number, over: Partial<Leaf> = {}): Leaf => ({
  ...completionLeafFields(REF, day, ACTOR, sha248),
  seq: 9,
  salt: 'ab'.repeat(16),
  ...over,
});
const check = (leaf: Leaf, planAt = PLAN, headAt = HEAD_AT) => checkCompletionLeaf(leaf, REF, planAt, headAt, sha248);

describe('dayStart', () => {
  it('is the start of the UTC day', () => {
    expect(dayStart(Date.UTC(2026, 11, 18, 23, 59, 59, 999))).toBe(Date.UTC(2026, 11, 18));
    expect(dayStart(Date.UTC(2026, 11, 18))).toBe(Date.UTC(2026, 11, 18));
  });

  it('is idempotent and never later than its input (property)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_102_444_800_000 }), (ms) => {
        const d = dayStart(ms);
        expect(dayStart(d)).toBe(d);
        expect(d).toBeLessThanOrEqual(ms);
        expect(ms - d).toBeLessThan(DAY);
      }),
    );
  });
});

describe('completionLeafFields: the event a resolution becomes', () => {
  it('is an issue.transitioned leaf about the milestone reference, dated by the start of the resolution day', () => {
    const f = completionLeafFields(REF, Date.UTC(2026, 11, 18, 17, 45, 12, 345), ACTOR, sha248);
    expect(f).toEqual({
      type: 'issue.transitioned',
      subject: REF,
      actorHash: ACTOR,
      sourceAt: Date.UTC(2026, 11, 18),
      sourceId: `completion:${REF}`,
      digest: sha248(completionDigestText(REF, Date.UTC(2026, 11, 18))).toString(),
    });
    expect(completionSourceId(REF)).toBe(f.sourceId);
  });

  it('discloses the day and nothing finer: two times on one day make the same leaf fields (property)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_000_000_000_000 }), fc.integer({ min: 0, max: DAY - 1 }), (ms, extra) => {
        const base = dayStart(ms);
        expect(completionLeafFields(REF, base, ACTOR, sha248)).toEqual(completionLeafFields(REF, base + extra, ACTOR, sha248));
      }),
    );
  });

  it('carries no issue key and no id: only the reference the customer already holds', () => {
    const text = JSON.stringify(completionLeafFields(REF, PLAN, ACTOR, sha248));
    expect(text).not.toMatch(/[A-Z]{2,}-[0-9]/);
  });
});

describe('checkCompletionLeaf', () => {
  it('accepts a completion on the plan day, on a later day, and on the last day of the window', () => {
    expect(check(leafOn(PLAN_DAY))).toEqual({ ok: true, day: PLAN_DAY });
    expect(check(leafOn(PLAN_DAY + 5 * DAY))).toEqual({ ok: true, day: PLAN_DAY + 5 * DAY });
    const last = PLAN_DAY + (COMPLETION_WINDOW_DAYS - 1) * DAY;
    expect(check(leafOn(last))).toEqual({ ok: true, day: last });
  });

  it('rejects a day before the plan day and a day past the window', () => {
    expect(check(leafOn(PLAN_DAY - DAY))).toEqual({ ok: false, reason: 'before-plan' });
    expect(check(leafOn(PLAN_DAY + COMPLETION_WINDOW_DAYS * DAY))).toEqual({ ok: false, reason: 'outside-window' });
  });

  it('rejects a time that is not the start of a day: a finer date would be a bigger disclosure', () => {
    const fine = PLAN_DAY + DAY + 1;
    // The digest names the day it was made for, so a leaf with a finer time and a matching digest is built on purpose here.
    const leaf = leafOn(PLAN_DAY + DAY, { sourceAt: fine, digest: sha248(completionDigestText(REF, fine)).toString() });
    expect(check(leaf)).toEqual({ ok: false, reason: 'not-a-day' });
  });

  it('rejects a date later than the head that holds it', () => {
    const day = PLAN_DAY + 3 * DAY;
    expect(check(leafOn(day), PLAN, day - 1)).toEqual({ ok: false, reason: 'after-head' });
    expect(check(leafOn(day), PLAN, day)).toEqual({ ok: true, day });
  });

  it("rejects any leaf that is not this milestone's completion leaf", () => {
    const good = leafOn(PLAN_DAY + DAY);
    const others: Partial<Leaf>[] = [
      { type: 'issue.estimate' },
      { subject: '999' },
      { sourceId: 'completion:999' },
      { sourceId: 'chg-1' },
      { digest: '12345' },
    ];
    for (const o of others) expect(check({ ...good, ...o }), JSON.stringify(o)).toEqual({ ok: false, reason: 'wrong-leaf' });
  });

  it('rejects a leaf made for another milestone', () => {
    const other = { ...completionLeafFields('777', PLAN_DAY + DAY, ACTOR, sha248), seq: 1, salt: 'cd'.repeat(16) };
    expect(check(other)).toEqual({ ok: false, reason: 'wrong-leaf' });
  });

  it('judges the leaf before its date, so a wrong leaf is named as one', () => {
    expect(check(leafOn(PLAN_DAY - DAY, { subject: 'x' }))).toEqual({ ok: false, reason: 'wrong-leaf' });
  });
});

describe('the charge covers every date the receiver can accept (P-5, technical-doc §5.2)', () => {
  const accepted = (): number[] => {
    const days: number[] = [];
    for (let off = -10; off <= COMPLETION_WINDOW_DAYS + 200; off++) {
      const r = check(leafOn(PLAN_DAY + off * DAY));
      if (r.ok) days.push(r.day);
    }
    return days;
  };

  it('accepts exactly COMPLETION_WINDOW_DAYS different days', () => {
    expect(new Set(accepted()).size).toBe(COMPLETION_WINDOW_DAYS);
  });

  it('the bits are the log2 of those days plus "no notice", rounded up, and no more', () => {
    const outputs = COMPLETION_WINDOW_DAYS + 1;
    expect(2 ** COST_COMPLETION_BITS).toBeGreaterThanOrEqual(outputs);
    expect(2 ** (COST_COMPLETION_BITS - 1)).toBeLessThan(outputs);
  });

  it('whatever the plan time, the accepted days are the window after its day (property)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: DAY, max: 4_000_000_000_000 }), fc.integer({ min: -400, max: 400 }), (plan, off) => {
        const day = dayStart(plan) + off * DAY;
        const r = checkCompletionLeaf(leafOn(day), REF, plan, day + 1000 * DAY, sha248);
        expect(r.ok).toBe(off >= 0 && off < COMPLETION_WINDOW_DAYS);
      }),
    );
  });

  it('the window reaches past the top rung of the ladder, counted in calendar days', () => {
    const top = LADDER_DAYS[LADDER_DAYS.length - 1] ?? 0;
    expect(COMPLETION_WINDOW_DAYS).toBeGreaterThanOrEqual(Math.ceil((top * 7) / 5));
  });

  it('one date and its completion fit one default ticket, so the notice is not starved by default', () => {
    expect(COST_BOUND_BITS + COST_COMPLETION_BITS).toBeLessThanOrEqual(DEFAULT_TICKET_BUDGET_BITS);
  });
});
