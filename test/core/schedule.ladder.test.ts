import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { LADDER_DAYS } from '../../packages/core/src/config';
import { pickBound } from '../../packages/core/src/schedule/ladder';

describe('pickBound', () => {
  it('returns the smallest rung that covers the finish time', () => {
    expect(pickBound(0, LADDER_DAYS)).toBe(3);
    expect(pickBound(3, LADDER_DAYS)).toBe(3);
    expect(pickBound(4, LADDER_DAYS)).toBe(5);
    expect(pickBound(10, LADDER_DAYS)).toBe(10);
    expect(pickBound(11, LADDER_DAYS)).toBe(14);
    expect(pickBound(56, LADDER_DAYS)).toBe(56);
  });

  it("returns 'beyond' above the top rung, and for an empty ladder", () => {
    expect(pickBound(57, LADDER_DAYS)).toBe('beyond');
    expect(pickBound(10_000, LADDER_DAYS)).toBe('beyond');
    expect(pickBound(0, [])).toBe('beyond');
  });

  it('is a covering rung, minimal, and monotone in the finish time', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }), (x, y) => {
        const [lo, hi] = x <= y ? [x, y] : [y, x];
        const a = pickBound(lo, LADDER_DAYS);
        const b = pickBound(hi, LADDER_DAYS);
        if (a !== 'beyond') {
          expect(a).toBeGreaterThanOrEqual(lo);
          expect(LADDER_DAYS.filter((r) => r >= lo && r < a)).toEqual([]);
        }
        if (b !== 'beyond') expect(a).not.toBe('beyond');
        if (a !== 'beyond' && b !== 'beyond') expect(a).toBeLessThanOrEqual(b);
      }),
    );
  });
});
