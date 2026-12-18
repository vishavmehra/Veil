// The what-if card as it is first drawn (P2, design-doc §12.4): before the plan is loaded, and with a plan and a scenario.
// It has to say, on the card, that nothing is sent, label every control, name tasks by issue key, and never use the verified
// date's words. Drawn as a first paint is, as the policy form's test does.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BOUND_CIRCUIT, buildGraph } from '@veil/core';
import type { WhatIfChange } from '@veil/core';
import { WhatIf } from '../../static/veil/WhatIf';
import type { WhatIfPlan } from '../../static/shared/what-if';

// The bridge refuses to load outside a Forge frame, and Atlaskit's compiled-CSS build does not load under the test runner;
// a plain element stands in for each component.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: { children?: ReactNode; isDisabled?: boolean; 'aria-label'?: string }) =>
      h('button', { disabled: p.isDisabled === true, 'aria-label': p['aria-label'] }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

function planOf(): WhatIfPlan {
  const g = buildGraph(
    [
      { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
      { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
      { key: 'FIX-3', remainingDays: 1, blocks: [] },
    ],
    'FIX-3',
  );
  if ('error' in g) throw new Error(g.error);
  return { tasks: g.tasks, edges: g.edges, milestoneIdx: g.milestoneIdx, keys: ['FIX-1', 'FIX-2', 'FIX-3'] };
}

const paint = (milestone: string, initial?: { plan: WhatIfPlan; changes?: WhatIfChange[] }): string =>
  renderToStaticMarkup(createElement(WhatIf, { milestone, ...(initial === undefined ? {} : { initial }) }));

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the what-if card before a plan is loaded', () => {
  const html = paint('FIX-3');

  it('names itself, says what it does and that nothing is sent', () => {
    expect(html).toContain('What if the plan moves?');
    expect(text(html)).toContain('Nothing is sent');
    expect(html).toContain('Load the plan');
  });

  it('offers no change form until there is a plan, and no figure', () => {
    expect(html).not.toContain('<select');
    expect(html).not.toContain('Add to the scenario');
    expect(text(html)).not.toMatch(/working days \(now/);
  });

  it('cannot load without a milestone', () => {
    expect(paint('')).toMatch(/<button[^>]*disabled[^>]*>Load the plan/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Load the plan/);
  });
});

describe('the what-if card with a plan and a scenario', () => {
  const slip: WhatIfChange = { kind: 'slip', task: 0, days: 2 };
  const html = paint('FIX-3', { plan: planOf(), changes: [slip, { kind: 'block', task: 1, by: 0 }] });

  it('draws the change form with every control labelled', () => {
    expect(html).toContain('What changes');
    expect(html).toContain('A task takes more or fewer days');
    expect(html).toContain('A task waits for something outside the plan');
    expect(html).toContain('Task');
    expect(html).toContain('Change in working days (a minus sign means fewer)');
    expect(html).toContain('Add to the scenario');
    // A label wraps each control (ui.tsx Field), so the screen reader reads the words with it.
    expect(html.match(/<label/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('names tasks by issue key, with their days', () => {
    expect(html).toContain('FIX-1 (3 working days)');
    expect(html).toContain('FIX-3 (1 working day)');
  });

  it('lists the scenario and lets each change be dropped, by name', () => {
    expect(text(html)).toContain('FIX-1 takes 2 working days more');
    expect(text(html)).toContain('FIX-2 waits for FIX-1');
    expect(html).toContain('aria-label="Drop this change: FIX-1 takes 2 working days more"');
    expect(html).toContain('Start over');
  });

  it('says what the scenario does to the milestone and its step, in a status region', () => {
    expect(html).toContain('role="status"');
    const t = text(html);
    // The head figure is the one this site's dates are counted with (BOUND_CIRCUIT); the other figure follows it.
    if (BOUND_CIRCUIT === 'staffed') {
      expect(t).toContain('With this scenario the milestone takes 9 working days (now 7 working days), counted as for the dates you send');
      expect(t).toContain('moves from the 7-day step to the 10-day step');
      expect(t).toContain('Without counting people: 4 working days now, 9 working days with this scenario');
    } else {
      expect(t).toContain('With this scenario the milestone takes 9 working days (now 4 working days), counted as for the dates you send');
      expect(t).toContain('moves from the 5-day step to the 10-day step');
      expect(t).toContain('With one person on one task at a time');
    }
    expect(t).toContain('Nothing is sent');
  });

  it('says the nothing-is-sent line once, not twice', () => {
    expect(text(html).match(/Nothing is sent/g)).toHaveLength(1);
  });

  it('never uses the words of the verified date', () => {
    expect(text(html)).not.toMatch(/\bproofs?\b|\bproved\b|\bverified\b/i);
  });

  it('with a plan and no change yet, says so and shows no figure', () => {
    const empty = text(paint('FIX-3', { plan: planOf() }));
    expect(empty).toContain('No changes yet');
    expect(empty).toContain('Plan loaded');
    expect(empty).not.toContain('With this scenario');
    expect(empty.match(/Nothing is sent/g)).toHaveLength(1);
  });

  it('shows a scenario the plan cannot take as a sentence, not a figure', () => {
    const loop = text(paint('FIX-3', { plan: planOf(), changes: [{ kind: 'block', task: 0, by: 2 }] }));
    expect(loop).toContain('two tasks wait for each other');
    expect(loop).not.toContain('With this scenario');
  });
});
