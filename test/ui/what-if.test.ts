// P2 item: the what-if ladder on the supplier's Schedule tab (design-doc §12.4). The plan is read once through the one
// existing call that hands it over (`schedule.snapshot`); every scenario after that is worked out in the browser. It must
// never send, commit, refresh or ask the backend for anything else, and what it says must never read like a verified date
// (I-1, I-3, I-7).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT, buildGraph } from '@veil/core';
import type { IssueInput, WhatIfChange } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { COPY } from '../../static/shared/copy';
import {
  addChange,
  buildChange,
  describeChange,
  evaluateWhatIf,
  loadWhatIfPlan,
  taskChoices,
  whatIfLines,
} from '../../static/shared/what-if';
import type { WhatIfPlan } from '../../static/shared/what-if';

const PLAN: IssueInput[] = [
  { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
  { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'acct-ann' },
  { key: 'FIX-3', remainingDays: 1, blocks: [], assignee: null },
];

function setup(issues: readonly IssueInput[] = PLAN, milestone = 'FIX-3', withKeys = true) {
  const graph = buildGraph(issues, milestone);
  if ('error' in graph) throw new Error(graph.error);
  const keys = [...new Set(issues.map((i) => i.key))];
  const calls: { name: string; request: unknown }[] = [];
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'schedule.snapshot')
      return Promise.resolve({ ...graph, snapshotId: 's1', salt: '1', milestoneRef: '2', ...(withKeys ? { keys } : {}) } as never);
    return Promise.reject(new Error(`unexpected call to ${name}`));
  };
  return { invoke, calls };
}

async function loaded(issues?: readonly IssueInput[], milestone?: string, withKeys?: boolean): Promise<WhatIfPlan> {
  const { invoke } = setup(issues, milestone, withKeys);
  const r = await loadWhatIfPlan(invoke, milestone ?? 'FIX-3');
  if (r.kind !== 'ready') throw new Error('plan did not load');
  return r.plan;
}

describe('loadWhatIfPlan', () => {
  it('reads the plan with the one call the staffing figure already makes, and nothing else', async () => {
    const { invoke, calls } = setup();
    const r = await loadWhatIfPlan(invoke, 'FIX-3');
    expect(r.kind).toBe('ready');
    expect(calls).toEqual([{ name: 'schedule.snapshot', request: { milestone: 'FIX-3' } }]);
  });

  it('fails closed, without throwing and without the reason on screen', async () => {
    const invoke: Invoke = () => Promise.reject(new Error('jira said no: FIX-9'));
    expect(await loadWhatIfPlan(invoke, 'FIX-3')).toEqual({ kind: 'failed' });
  });

  it('works without keys (an older backend): tasks are then named by position', async () => {
    const plan = await loaded(PLAN, 'FIX-3', false);
    expect(taskChoices(plan).map((c) => c.label)).toEqual(['Task 1', 'Task 2', 'Task 3']);
  });
});

describe('taskChoices', () => {
  it('lists the tasks in the plan by issue key with their days, and leaves padding out', async () => {
    const plan = await loaded();
    const choices = taskChoices(plan);
    expect(choices.map((c) => c.label)).toEqual(['FIX-1', 'FIX-2', 'FIX-3']);
    expect(choices.map((c) => c.days)).toEqual([3, 3, 1]);
    expect(choices.map((c) => c.idx)).toEqual([0, 1, 2]);
  });
});

describe('evaluateWhatIf and addChange', () => {
  it('works out the figures for a scenario on this device', async () => {
    const plan = await loaded();
    const out = evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 2 }]);
    expect(out).toMatchObject({ kind: 'ok', result: { before: { parallelDays: 4, step: 5 }, after: { parallelDays: 6, step: 7 } } });
  });

  it('adds a change that fits and returns the new list without touching the old one', async () => {
    const plan = await loaded();
    const first: WhatIfChange[] = [{ kind: 'slip', task: 0, days: 2 }];
    const r = addChange(plan, first, { kind: 'remove', task: 1 });
    expect(r).toEqual({ kind: 'added', changes: [{ kind: 'slip', task: 0, days: 2 }, { kind: 'remove', task: 1 }] });
    expect(first).toHaveLength(1);
  });

  it('refuses a change that closes a loop, names why, and keeps the scenario as it was', async () => {
    const plan = await loaded();
    expect(addChange(plan, [], { kind: 'block', task: 0, by: 2 })).toEqual({ kind: 'refused', error: 'cycle' });
  });

  it('refuses a change that is not allowed (days that are not whole, the milestone removed)', async () => {
    const plan = await loaded();
    expect(addChange(plan, [], { kind: 'slip', task: 0, days: 1.5 })).toEqual({ kind: 'refused', error: 'bad-change' });
    expect(addChange(plan, [], { kind: 'remove', task: 2 })).toEqual({ kind: 'refused', error: 'bad-milestone' });
  });

  it('names a plan that was already broken', async () => {
    const plan = await loaded([
      { key: 'FIX-1', remainingDays: 1, blocks: ['FIX-3'] },
      { key: 'FIX-3', remainingDays: 1, blocks: ['FIX-1'] },
    ]);
    expect(evaluateWhatIf(plan, [])).toEqual({ kind: 'error', error: 'cycle' });
  });
});

describe('buildChange', () => {
  it('builds each kind from what the form holds', () => {
    expect(buildChange('slip', 1, 0, '3')).toEqual({ kind: 'slip', task: 1, days: 3 });
    expect(buildChange('slip', 1, 0, '-2')).toEqual({ kind: 'slip', task: 1, days: -2 });
    expect(buildChange('remove', 1, 0, '3')).toEqual({ kind: 'remove', task: 1 });
    expect(buildChange('block', 1, 0, '3')).toEqual({ kind: 'block', task: 1, by: 0 });
    expect(buildChange('wait', 1, 0, '4')).toEqual({ kind: 'wait', task: 1, days: 4 });
  });

  it('turns a blank or a stray letter into days the planner refuses, never into a guess', async () => {
    const plan = await loaded();
    for (const text of ['', '  ', 'abc', '1.5', '0']) {
      for (const kind of ['slip', 'wait'] as const)
        expect(addChange(plan, [], buildChange(kind, 0, 1, text)), `${kind} "${text}"`).toEqual({ kind: 'refused', error: 'bad-change' });
    }
  });
});

describe('describeChange', () => {
  it('says each kind of change in the supplier\'s words, by issue key', async () => {
    const plan = await loaded();
    expect(describeChange(plan, { kind: 'slip', task: 0, days: 2 })).toBe('FIX-1 takes 2 working days more');
    expect(describeChange(plan, { kind: 'slip', task: 0, days: 1 })).toBe('FIX-1 takes 1 working day more');
    expect(describeChange(plan, { kind: 'slip', task: 1, days: -3 })).toBe('FIX-2 takes 3 working days fewer');
    expect(describeChange(plan, { kind: 'remove', task: 1 })).toContain('FIX-2 is removed');
    expect(describeChange(plan, { kind: 'block', task: 1, by: 0 })).toBe('FIX-2 waits for FIX-1');
    expect(describeChange(plan, { kind: 'wait', task: 0, days: 5 })).toBe('FIX-1 waits 5 working days for something outside the plan');
  });
});

describe('whatIfLines', () => {
  // P1 item 3: the head figure and the step are the ones the dates this site sends are made from (BOUND_CIRCUIT); the other
  // figure follows. Precedence only: 4 days now, 6 after (steps 5 and 7). Staffed: Ann does 5 then 3, then the last task, so
  // 7 now and 9 after (steps 7 and 10). The parallel build is covered by test/ui/staffed-switch.parallel.test.ts.
  it('shows both figures, the step it moves to and that nothing was sent', async () => {
    const plan = await loaded();
    const text = whatIfLines(evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 2 }])).join(' ');
    if (BOUND_CIRCUIT === 'staffed') {
      expect(text).toContain('takes 9 working days (now 7 working days)');
      expect(text).toContain('moves from the 7-day step to the 10-day step');
      expect(text).toContain('Without counting people: 4 working days now, 6 working days with this scenario');
    } else {
      expect(text).toContain('takes 6 working days (now 4 working days)');
      expect(text).toContain('moves from the 5-day step to the 7-day step');
      expect(text).toContain('7 working days now, 9 working days with this scenario');
    }
    expect(text).toContain('counted as for the dates you send');
    expect(text).toContain('Nothing is sent');
  });

  it('says so when the scenario moves nothing, and leaves the staffed line out when nobody is assigned', async () => {
    const plan = await loaded(PLAN.map((i) => ({ key: i.key, remainingDays: i.remainingDays, blocks: i.blocks })));
    const text = whatIfLines(evaluateWhatIf(plan, [{ kind: 'slip', task: 2, days: 1 }, { kind: 'slip', task: 2, days: -1 }])).join(' ');
    expect(text).toContain('does not move the milestone');
    expect(text).toContain('stays in the 5-day step');
    expect(text).not.toContain('one person on one task');
  });

  it('marks a scenario longer than the largest step', async () => {
    const plan = await loaded();
    const text = whatIfLines(evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 60 }])).join(' ');
    expect(text).toContain('beyond the largest step (56 working days)');
  });

  it('says each error in one sentence', async () => {
    const plan = await loaded();
    for (const error of ['cycle', 'bad-edge', 'bad-milestone', 'bad-change', 'no-room'] as const) {
      const lines = whatIfLines({ kind: 'error', error });
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain('{');
    }
    expect(whatIfLines(evaluateWhatIf(plan, [{ kind: 'remove', task: 2 }])).join(' ')).toContain('milestone');
  });

  it('never uses the words of the verified date: no "proof", "proved" or "verified"', async () => {
    const plan = await loaded();
    const outcomes = [
      evaluateWhatIf(plan, []),
      evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 2 }]),
      evaluateWhatIf(plan, [{ kind: 'slip', task: 0, days: 60 }]),
      evaluateWhatIf(plan, [{ kind: 'remove', task: 2 }]),
    ];
    for (const o of outcomes) expect(whatIfLines(o).join(' ')).not.toMatch(/\bproofs?\b|\bproved\b|\bverified\b/i);
    for (const [id, text] of Object.entries(COPY)) if (id.startsWith('tx.whatif.')) expect(text, id).not.toMatch(/\bproofs?\b|\bproved\b|\bverified\b/i);
  });
});

describe('the what-if surface never reaches the backend by itself', () => {
  it('evaluating and adding take no invoke at all: only loading does, and only once per load', async () => {
    const { invoke, calls } = setup();
    const r = await loadWhatIfPlan(invoke, 'FIX-3');
    if (r.kind !== 'ready') throw new Error('did not load');
    for (let i = 0; i < 5; i++) {
      addChange(r.plan, [], { kind: 'slip', task: 0, days: i + 1 });
      whatIfLines(evaluateWhatIf(r.plan, [{ kind: 'wait', task: 1, days: i + 1 }]));
    }
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot']);
  });
});

describe('the source of the what-if surface', () => {
  const sources = ['static/shared/what-if.ts', 'static/veil/WhatIf.tsx'].map((p) => [p, readFileSync(p, 'utf8')] as const);

  it('asks the backend for one thing, the plan, and never reaches a resolver that sends, commits or refreshes', () => {
    for (const [path, src] of sources) {
      const called = [...src.matchAll(/\binvoke\(\s*'([\w.]+)'/gi)].map((m) => m[1]);
      expect(called, path).toEqual(path.endsWith('what-if.ts') ? ['schedule.snapshot'] : []);
      for (const banned of ['schedule.submit', 'schedule.commit', 'schedule.refresh', 'schedule.request', 'probe.send', 'prover'])
        expect(src, `${path} mentions ${banned}`).not.toContain(banned);
    }
  });
});
