// The demo supplier card's pure helpers (static/shared/demo-supplier.ts): the history of verified dates for one request, the
// newest one and what it replaced, and the words for how the supplier flow ended.
import { describe, expect, it } from 'vitest';
import type { Crossing } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import { boundHistory, boundNow, flowResultText, flowStepText } from '../../static/shared/demo-supplier';

const row = (n: number, kind: Crossing['kind'], days?: number, issueKey = 'DEMO-1'): Crossing => ({
  n,
  at: '2026-12-18T09:00:00Z',
  kind,
  ref: `r${n}`,
  costBits: 0,
  ...(days === undefined ? {} : { verifiedBound: { days, issueKey, milestoneRef: '1' } }),
});

describe('boundHistory', () => {
  it('lists the verified dates for one request, oldest first, whatever order the rows come in', () => {
    const rows = [row(5, 'proof', 14), row(1, 'proof', 7), row(2, 'bound'), row(3, 'proof', 99, 'DEMO-2')];
    expect(boundHistory(rows, 'DEMO-1')).toEqual([7, 14]);
  });

  it('ignores a proof row that carries no verified date (the one this site sent)', () => {
    expect(boundHistory([row(1, 'proof')], 'DEMO-1')).toEqual([]);
  });
});

describe('boundNow', () => {
  it('is nothing until a date has arrived', () => {
    expect(boundNow([])).toBeUndefined();
  });

  it('shows the newest date, and what it replaced only when it differs', () => {
    expect(boundNow([7])).toEqual({ now: 7, was: undefined });
    expect(boundNow([7, 14])).toEqual({ now: 14, was: 7 });
    expect(boundNow([7, 7])).toEqual({ now: 7, was: undefined });
  });

  it('is the line the demo script shows for scene 3', () => {
    const c = boundNow([7, 14]);
    expect(t('tx.bound.changed', { b: c?.now ?? 0, old: c?.was ?? 0 })).toBe('Now within 14 working days (was 7)');
  });
});

describe('the words for the supplier flow', () => {
  it('has a line for every step and every way it can end', () => {
    for (const s of ['snapshot', 'planning', 'proving', 'submitting'] as const) expect(flowStepText(s)).not.toBe('');
    expect(flowResultText({ kind: 'sent', boundDays: 7 })).toContain('7');
    expect(flowResultText({ kind: 'beyond' })).toContain('Nothing was sent');
    expect(flowResultText({ kind: 'plan-error', error: 'cycle' })).toContain('cycle');
    expect(flowResultText({ kind: 'failed' })).toBe(COPY['tx.bound.failed']);
  });
});
