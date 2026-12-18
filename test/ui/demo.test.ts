// The guided demo's step logic (static/shared/demo.ts): which step is current, how each step is known to be done, what the
// page says under it, and the reads that tell. The reads run against a fake `invoke`, so nothing here needs a browser.
import { describe, expect, it } from 'vitest';
import type { Answer, Crossing, InboxItem, LedgerAccount, Probe } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import type { Invoke } from '../../static/shared/bridge';
import {
  DEMO_SLIP,
  DEMO_STEPS,
  NO_EVIDENCE,
  demoDone,
  demoHints,
  demoProgress,
  demoTicket,
  hintText,
  hostedPartner,
  mark,
  LOOPBACK_URL,
  readEvidence,
  restoreRun,
  setupLoopback,
  slipInstruction,
  stepText,
} from '../../static/shared/demo';
import type { DemoEvidence, DemoStepId } from '../../static/shared/demo';

const SELF = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HOSTED = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ev = (patch: Partial<DemoEvidence> = {}): DemoEvidence => ({ ...NO_EVIDENCE, ...patch });
const states = (e: DemoEvidence, marks: readonly DemoStepId[] = []): Record<string, string> =>
  Object.fromEntries(demoProgress(e, marks).map((p) => [p.step.id, p.state]));

describe('the request each run uses', () => {
  it('starts at DEMO-1 and moves on by one for each reset', () => {
    expect(demoTicket(0)).toBe('DEMO-1');
    expect(demoTicket(1)).toBe('DEMO-2');
    expect(demoTicket(41)).toBe('DEMO-42');
  });

  it('never makes an invalid key from a bad round', () => {
    expect(demoTicket(-3)).toBe('DEMO-1');
    expect(demoTicket(1.9)).toBe('DEMO-2');
  });
});

describe('steps', () => {
  it('follow the demo script: the file, the questions, the refusals, the supplier, then the Inspector and the limits', () => {
    expect(DEMO_STEPS.map((s) => s.id)).toEqual(['file', 'ask', 'refuse', 'pair', 'date', 'slip', 'inspect', 'limits']);
  });

  it('use only strings that exist in copy.ts', () => {
    for (const s of DEMO_STEPS) {
      expect(COPY, s.id).toHaveProperty(s.text);
      if (s.open !== undefined) expect(COPY, s.id).toHaveProperty(s.open.label);
    }
    for (const state of ['done', 'current', 'todo']) expect(COPY).toHaveProperty(`tx.demo.state.${state}`);
  });

  it('name the real buttons and leave no placeholder open', () => {
    const file = stepText(DEMO_STEPS[0] as (typeof DEMO_STEPS)[number]);
    expect(file).toContain(t('tx.demo.load'));
    expect(file).toContain(t('tx.portal.accept'));
    const ask = stepText(DEMO_STEPS[1] as (typeof DEMO_STEPS)[number]);
    expect(ask).toContain(t('tx.panel.agent.next'));
    expect(ask).toContain(t('tx.panel.agent.auto'));
    const pair = stepText(DEMO_STEPS[3] as (typeof DEMO_STEPS)[number]);
    expect(pair).toContain(t('tx.demo.begin'));
    const date = stepText(DEMO_STEPS[4] as (typeof DEMO_STEPS)[number]);
    expect(date).toContain(t('tx.bound.start'));
    expect(date).toContain(t('tx.bound.request', { partner: t('tx.demo.loopback.name') }));
    // Scene 3 says exactly what to add in Jira and which button to press after, in the words the screen uses.
    const slip = stepText(DEMO_STEPS[5] as (typeof DEMO_STEPS)[number]);
    expect(slip).toContain(t('tx.demo.heartbeat'));
    expect(slip).toBe(t('tx.demo.s.slip', { jira: slipInstruction(), check: t('tx.demo.heartbeat') }));
    expect(slipInstruction()).toContain(`"${DEMO_SLIP.summary}"`);
    expect(slipInstruction()).toContain(`${DEMO_SLIP.hours}h`);
    expect(slipInstruction()).toContain(`blocks ${DEMO_SLIP.blocksKey}`);
    for (const s of DEMO_STEPS) expect(stepText(s), s.id).not.toMatch(/\{\w+\}/);
  });

  it('only the steps about another page have a button to open it, and it opens the right page', () => {
    const opens = Object.fromEntries(DEMO_STEPS.map((s) => [s.id, s.open?.tab]));
    expect(opens).toEqual({
      file: undefined,
      ask: undefined,
      refuse: undefined,
      pair: 'partners',
      date: 'schedule',
      slip: undefined,
      inspect: 'inspector',
      limits: 'proves',
    });
  });
});

describe('progress', () => {
  it('starts on the first step with everything else still to do', () => {
    expect(states(ev())).toEqual({ file: 'current', ask: 'todo', refuse: 'todo', pair: 'todo', date: 'todo', slip: 'todo', inspect: 'todo', limits: 'todo' });
  });

  it('moves to the questions once the sample file was requested', () => {
    expect(states(ev(), ['file'])).toMatchObject({ file: 'done', ask: 'current' });
  });

  it('counts an answer as proof that the file was loaded and the policy allowed, even without the click', () => {
    expect(states(ev({ answered: 1 }))).toMatchObject({ file: 'done', ask: 'done', refuse: 'current' });
  });

  it('takes the refusals and the supplier steps from the product\'s own records', () => {
    expect(states(ev({ answered: 3, refused: 1 }))).toMatchObject({ refuse: 'done', pair: 'current' });
    expect(states(ev({ answered: 3, refused: 1, paired: true }))).toMatchObject({ pair: 'done', date: 'current' });
    expect(states(ev({ answered: 3, refused: 1, paired: true, dateReceived: true }))).toMatchObject({ date: 'done', slip: 'current' });
    expect(states(ev({ answered: 3, refused: 1, paired: true, dateReceived: true, dateChanged: true }))).toMatchObject({ slip: 'done', inspect: 'current' });
  });

  it('counts the Inspector and the limits page as done only when they were opened', () => {
    const all = ev({ answered: 3, refused: 1, paired: true, dateReceived: true, dateChanged: true });
    expect(states(all, ['inspect'])).toMatchObject({ inspect: 'done', limits: 'current' });
    expect(states(all, ['limits'])).toMatchObject({ inspect: 'current', limits: 'done' });
  });

  it('never locks a step: a later step can be done while an earlier one is not, and exactly one step is current', () => {
    const odd = demoProgress(ev(), ['inspect', 'limits']);
    expect(odd.find((p) => p.step.id === 'inspect')?.state).toBe('done');
    expect(odd.filter((p) => p.state === 'current')).toHaveLength(1);
    expect(odd.find((p) => p.step.id === 'file')?.state).toBe('current');
  });

  it('is finished only when every step is done', () => {
    const all = ev({ answered: 3, refused: 2, paired: true, dateReceived: true, dateChanged: true });
    expect(demoDone(all, ['file', 'inspect'])).toBe(false);
    expect(demoDone({ ...all, dateChanged: false }, ['file', 'inspect', 'limits'])).toBe(false); // scene 3 not played yet
    expect(demoDone(all, ['file', 'inspect', 'limits'])).toBe(true);
    expect(demoDone(ev(), [])).toBe(false);
  });

  it('adds a mark once', () => {
    expect(mark([], 'file')).toEqual(['file']);
    expect(mark(['file'], 'file')).toEqual(['file']);
    expect(mark(['file'], 'limits')).toEqual(['file', 'limits']);
  });
});

describe('what the page says under a step', () => {
  it('says nothing before anything happens', () => {
    for (const s of DEMO_STEPS) expect(demoHints(s.id, ev())).toEqual([]);
  });

  it('points at the policy when questions are waiting and nothing was answered', () => {
    const hints = demoHints('ask', ev({ waiting: 2 }));
    expect(hints).toEqual([{ kind: 'allow' }]);
    expect(hintText({ kind: 'allow' })).toContain(t('tx.portal.accept'));
  });

  it('counts answers, and shows the budget as spent when something was spent', () => {
    expect(demoHints('ask', ev({ answered: 3, spentBits: 1, budgetBits: 16 }))).toEqual([
      { kind: 'answers', n: 3 },
      { kind: 'budget', spent: 1, budget: 16 },
    ]);
    expect(hintText({ kind: 'budget', spent: 1, budget: 16 })).toContain('1 of 16 used');
  });

  it('offers the Secret question when the agent finished without spending, so the meter can be seen to move', () => {
    const hints = demoHints('ask', ev({ answered: 3, spentBits: 0, budgetBits: 16 }));
    expect(hints).toContainEqual({ kind: 'secret', spent: 0, budget: 16 });
    // The meter moves by pressing the labelled demo button, which sends the pack's one Secret question.
    expect(hintText({ kind: 'secret', spent: 0, budget: 16 })).toContain(t('tx.demo.secret'));
  });

  it('counts the refusals and says a refusal costs nothing', () => {
    expect(demoHints('refuse', ev({ refused: 2 }))).toEqual([{ kind: 'refused', n: 2 }]);
    expect(hintText({ kind: 'refused', n: 2 })).toContain('costs nothing');
  });
});

describe('a saved run', () => {
  it('is restored as it was written', () => {
    expect(restoreRun({ round: 2, marks: ['file', 'inspect'] })).toEqual({ round: 2, marks: ['file', 'inspect'] });
  });

  it('is made safe when storage holds something else', () => {
    expect(restoreRun(undefined)).toEqual({ round: 0, marks: [] });
    expect(restoreRun('x')).toEqual({ round: 0, marks: [] });
    expect(restoreRun({ round: -1, marks: 'file' })).toEqual({ round: 0, marks: [] });
    expect(restoreRun({ round: 1.5, marks: ['file', 'boss', 7] })).toEqual({ round: 0, marks: ['file'] });
  });
});

// --- reading the evidence ------------------------------------------------------------------------------------------------

const probe = (id: string): Probe => ({ id, text: 'from requests return count() as bool', schemaId: 'har/1', sender: SELF, sig: '' });
const release = (id: string): InboxItem => ({ probe: probe(id), decision: { kind: 'release', costBits: 0 } as InboxItem['decision'] });
const refuse = (id: string): InboxItem => ({
  probe: probe(id),
  decision: { kind: 'refuse', rule: 'sealed-dependency', detail: '' } as InboxItem['decision'],
});
const answer = (probeId: string): Answer => ({ probeId, value: 1, costBits: 0, tick: 1, fileHash: 'h' }) as unknown as Answer;
const crossing = (kind: Crossing['kind'], n: number): Crossing => ({ n, at: '2026-12-18T09:00:00Z', kind, ref: `r${n}`, costBits: 0 });
/** A proof row as the receiving site writes it: it carries the bound it verified. The sender's own row for it does not. */
const verifiedProof = (n: number): Crossing => ({
  ...crossing('proof', n),
  verifiedBound: { days: 7, issueKey: 'DEMO-1', milestoneRef: '1' },
});

interface World {
  answers?: Answer[];
  inbox?: InboxItem[];
  ledger?: Partial<LedgerAccount>;
  timeline?: Crossing[];
  failing?: string[];
}

function invokeFor(world: World): { invoke: Invoke; calls: { name: string; request: unknown }[] } {
  const calls: { name: string; request: unknown }[] = [];
  const invoke = ((name: string, request: unknown) => {
    calls.push({ name, request });
    if (world.failing?.includes(name) === true) return Promise.reject(new Error(`${name} failed`));
    if (name === 'answers.list') return Promise.resolve(world.answers ?? []);
    if (name === 'probe.inbox') return Promise.resolve(world.inbox ?? []);
    if (name === 'ledger.get') return Promise.resolve({ partner: SELF, scope: 's', budgetBits: 16, spentBits: 0, entries: [], ...world.ledger });
    if (name === 'inspector.timeline') return Promise.resolve({ items: world.timeline ?? [], next: null });
    return Promise.reject(new Error(`unexpected ${name}`));
  }) as Invoke;
  return { invoke, calls };
}

const read = (world: World, partners: { id: string; state: string }[] = [], loopback = false) => {
  const { invoke, calls } = invokeFor(world);
  return readEvidence(invoke, { self: SELF, ticket: 'DEMO-1', partners, loopback }).then((r) => ({ ...r, calls }));
};

describe('readEvidence', () => {
  it('counts one answer once, however many records of it there are (this site is both sides)', async () => {
    const { evidence } = await read({ answers: [answer('p1'), answer('p1'), answer('p2')] });
    expect(evidence.answered).toBe(2);
  });

  it('counts questions waiting for an answer, and the ones the gate refused', async () => {
    const { evidence } = await read({
      inbox: [release('p1'), release('p2'), refuse('p3'), refuse('p4')],
      answers: [answer('p1')],
    });
    expect(evidence).toMatchObject({ answered: 1, waiting: 1, refused: 2 });
  });

  it('reads the budget for this request from the ledger', async () => {
    const { evidence } = await read({ ledger: { spentBits: 1, budgetBits: 16 } });
    expect(evidence).toMatchObject({ spentBits: 1, budgetBits: 16 });
  });

  it('finds the supplier only among active partners other than this site', () => {
    expect(hostedPartner(SELF, [{ id: SELF, state: 'active' }])).toBeUndefined();
    expect(hostedPartner(SELF, [{ id: HOSTED, state: 'pending' }])).toBeUndefined();
    expect(hostedPartner(SELF, [{ id: SELF, state: 'active' }, { id: HOSTED, state: 'active' }])).toBe(HOSTED);
  });

  it('is not paired, and does not look at any timeline, without a supplier', async () => {
    const { evidence, calls } = await read({}, [{ id: HOSTED, state: 'pending' }]);
    expect(evidence).toMatchObject({ paired: false, dateReceived: false });
    expect(calls.map((c) => c.name)).not.toContain('inspector.timeline');
  });

  it('knows a verified date arrived when the supplier\'s timeline holds one', async () => {
    const partners = [{ id: HOSTED, state: 'active' }];
    const none = await read({ timeline: [crossing('head', 0), crossing('bound', 1)] }, partners);
    expect(none.evidence).toMatchObject({ paired: true, dateReceived: false });
    const some = await read({ timeline: [crossing('head', 0), verifiedProof(1)] }, partners);
    expect(some.evidence).toMatchObject({ paired: true, dateReceived: true });
    expect(some.calls.find((c) => c.name === 'inspector.timeline')?.request).toEqual({ partner: HOSTED, cursor: null });
  });

  it('counts only a date for this run\'s request: a date from an earlier run does not finish the step after a reset', async () => {
    const earlier: Crossing = { ...crossing('proof', 1), verifiedBound: { days: 7, issueKey: 'DEMO-0', milestoneRef: '1' } };
    const { evidence } = await read({ timeline: [earlier] }, [{ id: HOSTED, state: 'active' }]);
    expect(evidence).toMatchObject({ dateReceived: false, dateChanged: false });
  });

  it('knows the date moved only when two dates for this request differ (scene 3)', async () => {
    const partners = [{ id: HOSTED, state: 'active' }];
    const at = (n: number, days: number): Crossing => ({ ...crossing('proof', n), verifiedBound: { days, issueKey: 'DEMO-1', milestoneRef: '1' } });
    expect((await read({ timeline: [at(1, 10)] }, partners)).evidence).toMatchObject({ dateReceived: true, dateChanged: false });
    expect((await read({ timeline: [at(1, 10), at(2, 10)] }, partners)).evidence.dateChanged).toBe(false);
    expect((await read({ timeline: [at(1, 10), at(2, 14)] }, partners)).evidence).toMatchObject({ dateReceived: true, dateChanged: true });
  });

  it('reads past the first page of the timeline: over loopback it also holds every question of the run', async () => {
    const rows: Crossing[] = [...Array.from({ length: 60 }, (_, i) => crossing('probe', i)), verifiedProof(60)];
    const calls: unknown[] = [];
    const invoke = ((name: string, request: { cursor: string | null }) => {
      if (name !== 'inspector.timeline') return Promise.resolve(name === 'ledger.get' ? { budgetBits: 16, spentBits: 0, entries: [] } : []);
      calls.push(request.cursor);
      const from = request.cursor === null ? 0 : Number(request.cursor);
      const items = rows.slice(from, from + 50);
      return Promise.resolve({ items, next: from + 50 < rows.length ? String(from + 50) : null });
    }) as Invoke;
    const { evidence } = await readEvidence(invoke, { self: SELF, ticket: 'DEMO-1', partners: [{ id: SELF, state: 'active' }], loopback: true });
    expect(evidence.dateReceived).toBe(true);
    expect(calls).toEqual([null, '50']);
  });

  it('does not count a proof this site only sent: only a date it verified counts as received', async () => {
    const sentOnly = await read({ timeline: [crossing('proof', 1)] }, [{ id: HOSTED, state: 'active' }]);
    expect(sentOnly.evidence.dateReceived).toBe(false);
  });

  it('over loopback the supplier is this site: paired, and the timeline read is its own', async () => {
    const before = await read({}, [], false);
    expect(before.evidence.paired).toBe(false);
    const on = await read({ timeline: [verifiedProof(1)] }, [{ id: SELF, state: 'active' }], true);
    expect(on.evidence).toMatchObject({ paired: true, dateReceived: true });
    expect(on.calls.find((c) => c.name === 'inspector.timeline')?.request).toEqual({ partner: SELF, cursor: null });
  });

  it('a real hosted partner still wins over loopback', async () => {
    const both = await read({}, [{ id: HOSTED, state: 'active' }], true);
    expect(both.calls.find((c) => c.name === 'inspector.timeline')?.request).toEqual({ partner: HOSTED, cursor: null });
  });

  it('keeps going when one read fails: the others count, and the failure is reported in the backend\'s words', async () => {
    const { evidence, problem } = await read({ answers: [answer('p1')], failing: ['ledger.get'] });
    expect(evidence.answered).toBe(1);
    expect(evidence.budgetBits).toBeUndefined();
    expect(problem).toBe('ledger.get failed');
  });

  it('reports nothing when every read works', async () => {
    expect((await read({})).problem).toBeUndefined();
  });

  it('asks only for ids, scopes and a cursor: nothing from the file and no question text (I-1)', async () => {
    const { calls } = await read({}, [{ id: HOSTED, state: 'active' }]);
    expect(calls.map((c) => c.name).sort()).toEqual(['answers.list', 'inspector.timeline', 'ledger.get', 'probe.inbox']);
    expect(calls.find((c) => c.name === 'answers.list')?.request).toEqual({ scope: 'ticket:DEMO-1' });
    expect(calls.find((c) => c.name === 'ledger.get')?.request).toEqual({ partner: SELF, scope: 'ticket:DEMO-1' });
  });
});

// --- connecting the demo supplier ---------------------------------------------------------------------------------------

describe('setupLoopback', () => {
  const partner = (state: 'pending' | 'active') => ({ id: SELF, name: '', inboundUrl: LOOPBACK_URL, state });
  const fake = (joined: ReturnType<typeof partner>) => {
    const calls: { name: string; request: unknown }[] = [];
    const invoke = ((name: string, request: unknown) => {
      calls.push({ name, request });
      if (name === 'partner.join') return Promise.resolve(joined);
      if (name === 'partner.confirm') return Promise.resolve(partner('active'));
      return Promise.reject(new Error(`unexpected ${name}`));
    }) as unknown as Invoke;
    return { invoke, calls };
  };

  it('joins with the loopback marker, then confirms a pending partner', async () => {
    const { invoke, calls } = fake(partner('pending'));
    expect((await setupLoopback(invoke)).state).toBe('active');
    expect(calls).toEqual([
      { name: 'partner.join', request: { code: '', inboundUrl: LOOPBACK_URL } },
      { name: 'partner.confirm', request: { partner: SELF } },
    ]);
  });

  it('leaves an active partner alone: confirming twice would send a second, unrelated head', async () => {
    const { invoke, calls } = fake(partner('active'));
    await setupLoopback(invoke);
    expect(calls.map((c) => c.name)).toEqual(['partner.join']);
  });
});
