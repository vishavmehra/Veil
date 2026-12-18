// P1 item 3 (task p1-staffed-switch): the supplier's cards with the switch at 'parallel', the value the shipped build had
// before 2026-12-18 (mocked: the shipped BOUND_CIRCUIT is now 'staffed', covered by staffing-preview.test.ts and
// what-if.test.ts). The figure and step the cards call "what your partner sees" must be the ones a date is made from,
// whichever circuit that is, and the staffing card must not say the dates are counted its way when they are not.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  BOUND_CIRCUIT: 'parallel',
}));

const { BOUND_CIRCUIT, buildGraph } = await import('@veil/core');
const { COPY } = await import('../../static/shared/copy');
const { staffingLines } = await import('../../static/shared/staffing-preview');
const { evaluateWhatIf, whatIfLines } = await import('../../static/shared/what-if');

describe('with BOUND_CIRCUIT at parallel', () => {
  it('is mocked', () => {
    expect(BOUND_CIRCUIT).toBe('parallel');
  });

  it('the staffing card says its figure is not what a partner can check', () => {
    const text = staffingLines({ kind: 'ok', staffedDays: 7, precedenceDays: 4, people: 1, step: 7 }).join(' ');
    expect(text).toContain(COPY['tx.staff.local']);
    expect(text).not.toContain(COPY['tx.staff.local.staffed']);
  });

  it('the what-if card heads with the precedence-only figure and its step, then the staffed one', () => {
    const graph = buildGraph(
      [
        { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
        { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
        { key: 'FIX-3', remainingDays: 1, blocks: [], assignee: null },
      ],
      'FIX-3',
    );
    if ('error' in graph) throw new Error(graph.error);
    const plan = { tasks: graph.tasks, edges: graph.edges, milestoneIdx: graph.milestoneIdx, keys: [] };
    const text = whatIfLines(evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 2 }])).join(' ');
    expect(text).toContain('takes 6 working days (now 4 working days)');
    expect(text).toContain('moves from the 5-day step to the 7-day step');
    expect(text).toContain('With one person on one task at a time: 7 working days now, 9 working days with this scenario');
    expect(text).not.toContain('Without counting people');
  });
});
