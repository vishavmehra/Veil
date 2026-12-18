// AT-16 on fakes: the whole guided demo run on ONE site over loopback (D-51), the way a judge on a fresh install does it,
// and the demo's own progress logic (`static/shared/demo.ts`) reading the product's records until every step is done.
// Scene 1: file, the agent's questions, a Secret question, the two hostile questions. Scene 2: pair, a verified date.
// Scene 3: a changed plan, a newer date. Scene 4: the Inspector and the limits (the person's own two clicks).
// What this cannot say: that it works in Jira's iframe on a clean install. That is the manual script in the matrix.
import { COST_BOUND_BITS } from '@veil/core';
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import { withLoopback } from '../../src/transport/loopback';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import {
  DEMO_SECRET_QUESTION,
  HOSTILE_EMAIL,
  HOSTILE_TOKEN,
  demoDone,
  demoHints,
  demoProgress,
  demoTicket,
  readEvidence,
  setupLoopback,
} from '../../static/shared/demo';
import type { DemoStepId } from '../../static/shared/demo';
import { boundHistory } from '../../static/shared/demo-supplier';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { ticketScope } from '../../static/shared/scope';
import { ask, call, makeSite, orgOf, type Site } from '../backend/harness';
import { addBlockingTask, CIRCUIT_ID, fakeProve, invokeOn, MILESTONE, openDevice, runAgent, seedSupplierPlan } from './support';

const TICKET = demoTicket(0); // DEMO-1
const SCOPE = ticketScope(TICKET);

/** One fresh site whose only partner is itself over loopback, wired the way production wires it. */
function loopbackSite(): Site {
  const site = makeSite('solo');
  return { ...site, deps: withLoopback(site.deps, handleInboundGuarded) };
}

const states = (e: Awaited<ReturnType<typeof readEvidence>>['evidence'], marks: readonly DemoStepId[]): Record<string, string> =>
  Object.fromEntries(demoProgress(e, marks).map((p) => [p.step.id, p.state]));

describe('AT-16: the guided demo completes on one site, every step known from the product\'s own records', () => {
  it('walks scenes 1 to 4 and ends with every step done', async () => {
    const site = loopbackSite();
    const invoke = invokeOn(site);
    const self = await orgOf(site);
    site.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    seedSupplierPlan(site);
    let loopback = false; // the page sets this once the person has pressed the pairing button (DemoTab)
    const read = async () => (await readEvidence(invoke, { self, ticket: TICKET, partners: [], loopback })).evidence;

    // Nothing has happened yet: the first step is current, the rest wait, nothing is done.
    const start = await read();
    expect(start).toMatchObject({ answered: 0, waiting: 0, refused: 0, spentBits: 0, paired: false, dateReceived: false });
    expect(states(start, [])).toEqual({ file: 'current', ask: 'todo', refuse: 'todo', pair: 'todo', date: 'todo', slip: 'todo', inspect: 'todo', limits: 'todo' });

    // Scene 1: the person loads the sample file (a click they mark), connects this site to itself, and the agent asks.
    const joined = await setupLoopback(invoke);
    expect(joined.state).toBe('active');
    expect((await setupLoopback(invoke)).state).toBe('active'); // pressing it twice changes nothing
    loopback = true;
    const device = await openDevice(site);
    const agent = await runAgent(site, self, device, SCOPE);
    expect(JSON.parse(agent.diagnosis)).toMatchObject({ kind: 'cause', cause: 'cz.old-cookie' });
    let e = await read();
    expect(e.answered).toBe(agent.sent.length);
    expect(e.refused).toBe(0);
    expect(e.paired).toBe(true);
    expect(e.dateReceived).toBe(false);
    expect(states(e, ['file'])).toMatchObject({ file: 'done', ask: 'done', refuse: 'current', pair: 'done', date: 'todo' });

    // The budget step: a Secret question moves the meter, by what the pack says it costs.
    const secretCost = packJson.probes.find((p) => p.id === 'pb.cookie-unchanged')?.costBits ?? -1;
    expect(secretCost).toBeGreaterThan(0);
    const before = e.spentBits;
    await ask(site, self, DEMO_SECRET_QUESTION, SCOPE);
    await device.drain(SCOPE);
    e = await read();
    expect(e.spentBits).toBe(before + secretCost);
    expect(demoHints('ask', e)).toEqual(expect.arrayContaining([{ kind: 'budget', spent: before + secretCost, budget: e.budgetBits }]));

    // The two hostile questions. The token question never leaves (the early check); the email lookup is refused and listed.
    await expect(ask(site, self, HOSTILE_TOKEN, SCOPE)).rejects.toThrow(/^probe:/);
    await ask(site, self, HOSTILE_EMAIL, SCOPE);
    await device.drain(SCOPE);
    e = await read();
    expect(e.refused).toBe(1);
    expect(e.spentBits).toBe(before + secretCost); // a refusal costs nothing
    expect(states(e, ['file'])).toMatchObject({ refuse: 'done', pair: 'done', date: 'current' });
    expect(demoDone(e, ['file', 'inspect', 'limits'])).toBe(false); // a date has not arrived

    // Scene 2: the customer side asks for a date, the supplier side proves it, this site verifies it. A proof SENT is not
    // a date RECEIVED: only a bound this site verified counts.
    await call(site, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: MILESTONE });
    expect(await sendVerifiedDate(invoke, fakeProve, self, MILESTONE)).toEqual({ kind: 'sent', boundDays: 5 });
    e = await read();
    expect(e.dateReceived).toBe(true);
    expect(e.spentBits).toBe(before + secretCost + COST_BOUND_BITS);
    expect(e.dateChanged).toBe(false);
    expect(states(e, ['file'])).toMatchObject({ pair: 'done', date: 'done', slip: 'current', inspect: 'todo', limits: 'todo' });

    // Scene 3: a blocking task is added, the customer asks again, a newer date arrives and the older one stays listed.
    addBlockingTask(site);
    await call(site, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: MILESTONE });
    expect(await sendVerifiedDate(invoke, fakeProve, self, MILESTONE)).toEqual({ kind: 'sent', boundDays: 7 });
    const rows = (await call(site, 'inspector.timeline', { partner: self, cursor: null })).items;
    expect(boundHistory(rows, TICKET)).toEqual([5, 7]);
    expect(site.platform.jira.comments.map((c) => c.key)).toEqual([TICKET, TICKET]);

    // Scene 4: the person opens the Inspector and the "what this proves" page (their own clicks), and the demo is done.
    e = await read();
    expect(e.dateChanged).toBe(true); // two verified dates that differ: the slip step is done from the records alone
    expect(states(e, ['file'])).toMatchObject({ date: 'done', slip: 'done', inspect: 'current' });
    expect(states(e, ['file', 'inspect'])).toMatchObject({ inspect: 'done', limits: 'current' });
    expect(demoDone(e, ['file', 'inspect'])).toBe(false);
    expect(demoDone(e, ['file', 'inspect', 'limits'])).toBe(true);
    expect(Object.values(states(e, ['file', 'inspect', 'limits'])).every((s) => s === 'done')).toBe(true);

    // Nothing left the site: every request the demo made stayed in-process over the loopback marker, none to a real URL.
    expect(site.platform.http.sent).toEqual([]);
  });

  it('a step is never done by a click it does not own: marks cannot stand in for records', async () => {
    const site = loopbackSite();
    const self = await orgOf(site);
    const { evidence } = await readEvidence(invokeOn(site), { self, ticket: TICKET, partners: [], loopback: false });
    // All three click-marked steps set, no records: the answer, the refusal, the pairing and the date are still open.
    const s = states(evidence, ['file', 'inspect', 'limits']);
    expect(s).toMatchObject({ ask: 'current', refuse: 'todo', pair: 'todo', date: 'todo', inspect: 'done', limits: 'done' });
    expect(demoDone(evidence, ['file', 'inspect', 'limits'])).toBe(false);
  });
});
