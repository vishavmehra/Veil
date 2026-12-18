// P1 item 3: the "with staffing" figure on the supplier's Schedule tab. It is worked out in the browser from the plan the
// backend already hands over for a verified date. It reads and shows; it must never send, commit or refresh anything,
// and what it says must never read like the verified date (I-1, I-7).
import { describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT, buildGraph } from '@veil/core';
import type { IssueInput } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { COPY } from '../../static/shared/copy';
import { previewStaffing, staffingLines } from '../../static/shared/staffing-preview';

const PLAN: IssueInput[] = [
  { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
  { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
  { key: 'FIX-3', remainingDays: 1, blocks: [], assignee: null },
];

function setup(issues: readonly IssueInput[], milestone = 'FIX-3') {
  const graph = buildGraph(issues, milestone);
  if ('error' in graph) throw new Error(graph.error);
  const calls: { name: string; request: unknown }[] = [];
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'schedule.snapshot') return Promise.resolve({ ...graph, snapshotId: 's1', salt: '1', milestoneRef: '2' } as never);
    return Promise.reject(new Error(`unexpected call to ${name}`));
  };
  return { invoke, calls };
}

describe('previewStaffing', () => {
  it('gives the staffed figure beside the precedence-only one, with the ladder step it falls in', async () => {
    const { invoke } = setup(PLAN);
    expect(await previewStaffing(invoke, 'FIX-3')).toEqual({ kind: 'ok', staffedDays: 7, precedenceDays: 4, people: 1, step: 7 });
  });

  it('reads the plan and nothing else: no commit, no submit, no refresh, only the milestone in the request', async () => {
    const { invoke, calls } = setup(PLAN);
    await previewStaffing(invoke, 'FIX-3');
    expect(calls).toEqual([{ name: 'schedule.snapshot', request: { milestone: 'FIX-3' } }]);
  });

  it('says there are no people when no issue has an assignee, and the two figures agree', async () => {
    const { invoke } = setup(PLAN.map((i) => ({ key: i.key, remainingDays: i.remainingDays, blocks: i.blocks })));
    expect(await previewStaffing(invoke, 'FIX-3')).toMatchObject({ kind: 'ok', staffedDays: 4, precedenceDays: 4, people: 0 });
  });

  it('marks a plan longer than the largest step', async () => {
    const { invoke } = setup([
      { key: 'FIX-1', remainingDays: 40, blocks: ['FIX-3'], assignee: 'a' },
      { key: 'FIX-2', remainingDays: 40, blocks: ['FIX-3'], assignee: 'a' },
      { key: 'FIX-3', remainingDays: 0, blocks: [] },
    ]);
    expect(await previewStaffing(invoke, 'FIX-3')).toMatchObject({ kind: 'ok', staffedDays: 80, precedenceDays: 40, step: 'beyond' });
  });

  it('names a cycle', async () => {
    const { invoke } = setup([
      { key: 'FIX-1', remainingDays: 1, blocks: ['FIX-3'] },
      { key: 'FIX-3', remainingDays: 1, blocks: ['FIX-1'] },
    ]);
    expect(await previewStaffing(invoke, 'FIX-3')).toEqual({ kind: 'plan-error', error: 'cycle' });
  });

  it('fails closed when the plan cannot be read, without throwing', async () => {
    const invoke: Invoke = () => Promise.reject(new Error('jira said no'));
    expect(await previewStaffing(invoke, 'FIX-3')).toEqual({ kind: 'failed' });
  });
});

describe('staffingLines', () => {
  const ok = { kind: 'ok', staffedDays: 7, precedenceDays: 4, people: 1, step: 7 } as const;

  // P1 item 3: the last line says how the figure relates to the dates this site sends, which is BOUND_CIRCUIT. The other
  // value is covered by test/ui/staffed-switch.parallel.test.ts.
  it('shows both figures and says the staffed one stays on this device, and whether the dates sent are made from it', () => {
    const text = staffingLines(ok).join(' ');
    expect(text).toContain('7 working days');
    expect(text).toContain('4');
    expect(text).toContain(BOUND_CIRCUIT === 'staffed' ? COPY['tx.staff.local.staffed'] : COPY['tx.staff.local']);
    expect(text).toContain('7-day step');
  });

  it('says when counting people changes nothing, and when nobody is assigned', () => {
    expect(staffingLines({ ...ok, staffedDays: 4 }).join(' ')).toContain('either way');
    expect(staffingLines({ ...ok, staffedDays: 4, people: 0 }).join(' ')).toContain('No assignees');
  });

  it('handles a plan beyond the ladder and the two failures', () => {
    expect(staffingLines({ ...ok, staffedDays: 80, step: 'beyond' }).join(' ')).toContain('largest step');
    expect(staffingLines({ kind: 'failed' }).join(' ')).toContain('Nothing was sent');
    expect(staffingLines({ kind: 'plan-error', error: 'cycle' }).join(' ')).toContain('cycle');
  });

  it('never uses the words of the verified date: no "proof", "proved" or "verified" in the staffed lines', () => {
    for (const p of [ok, { ...ok, staffedDays: 4 }, { ...ok, people: 0 }, { ...ok, step: 'beyond' as const }])
      expect(staffingLines(p).join(' ')).not.toMatch(/\bproofs?\b|\bproved\b|\bverified\b/i);
  });
});
