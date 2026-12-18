// Backend-written text comes from the one copy table (CLAUDE.md 4.2) and never claims more than the design doc allows (I-7).
import { describe, expect, it } from 'vitest';
import { boundChangedComment, boundComment } from '../../src/text';

describe('boundComment', () => {
  it('fills the bound and the plan date, and carries the not-a-guarantee disclaimer', () => {
    const text = boundComment(7, '2026-12-17');
    expect(text).toContain('within 7 working days');
    expect(text).toContain('as of 2026-12-17'); // SEC-06: a bound is about a plan on a day, and the reader sees the day
    expect(text).toContain('not a delivery guarantee');
  });

  it('carries the parallel assumption and the development-setup limit wherever it describes a proof (design-doc §12.5, §22 rule 5)', () => {
    const text = boundComment(7, '2026-12-17');
    expect(text).toContain('Assumes tasks can run in parallel.');
    expect(text).toContain('Development setup — not production-secure.');
    expect(boundComment(7, '2026-12-17', undefined, 'parallel')).toBe(text); // the weaker statement is the default
  });

  // P1 item 3: a date from the staffed circuit says what that circuit shows, what it does not, and the same limits.
  it('for a staffed date: the assignees line, what it does not show, and the same limits, with no parallel line', () => {
    const text = boundComment(7, '2026-12-17', undefined, 'staffed');
    expect(text).toContain('within 7 working days');
    expect(text).toContain('as of 2026-12-17');
    expect(text).toContain('no assigned person works on two tasks at once');
    expect(text).toContain('It does not show that the assignees are right');
    expect(text).toContain('not a delivery guarantee');
    expect(text).toContain('Development setup — not production-secure.');
    expect(text).not.toContain('parallel');
    expect(boundChangedComment(7, 5, '2026-12-17', 3, 'staffed')).toContain('(was within 5)');
    expect(boundChangedComment(7, 5, '2026-12-17', 3, 'staffed')).toContain('sub-supplier');
  });
});
