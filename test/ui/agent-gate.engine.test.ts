// P2 Agent Gate through the browser engine: a snapshot of the owner's Jira issues is loaded in this page, a probe about
// it is answered here, and only the bounded value goes to the backend (I-1). The row host runs in-process; the Worker is
// only a transport.
import { describe, expect, it } from 'vitest';
import { decide, JIRA_ISSUES_SCHEMA, TICK_MS } from '@veil/core';
import type { Accounts, InboxItem, LedgerAccount, Probe } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:AGENT-1';
const SENTINEL = 'VEILMARK-jira-body-9f3a';
const NOW = '2026-12-18T00:00:00.000Z';

const issue = (n: number, status: string, assignee: string | null, type = 'Task') => ({
  id: String(n),
  key: `TASK-${n}`,
  fields: {
    summary: `${SENTINEL} summary ${n}`,
    description: { type: 'doc', content: [{ type: 'text', text: `${SENTINEL} description ${n}` }] },
    status: { statusCategory: { key: status } },
    priority: { name: 'High' },
    issuetype: { name: type },
    assignee: assignee === null ? null : { accountId: `${SENTINEL}-acct-${assignee}` },
    created: '2026-12-10T00:00:00.000+0000',
    updated: '2026-12-16T00:00:00.000+0000',
    comment: { total: 0, comments: [] },
  },
});

const SNAPSHOT = JSON.stringify({
  v: 1,
  fetchedAt: NOW,
  issues: [
    issue(1, 'done', 'a'),
    issue(2, 'indeterminate', 'a', 'Bug'),
    issue(3, 'indeterminate', 'b', 'Bug'),
    issue(4, 'new', null, 'Bug'),
    issue(5, 'done', 'c'),
  ],
});

const PUBLIC_COUNT = 'from lines where status == "in_progress" return count() in buckets [0, 1, 2, 3, 10]'; // Public, 0 bits
const SECRET_EXISTS = 'from lines where assignee == "x" return exists() as bool'; // Secret, 1 bit
const SEALED_PICK = 'from lines where summary == "x" return exists() as bool'; // Sealed field in a filter: refused at the gate

const probe = (id: string, text: string): Probe => ({ id, text, schemaId: 'jira-issues/1', sender: PARTNER, sig: 'sig' });

const account = (scope: string, budget: number): LedgerAccount => ({ partner: PARTNER, scope, budgetBits: budget, spentBits: 0, entries: [] });
const fresh = (): Accounts => ({ ticket: account(SCOPE, 16), relationship: account('relationship', 64) });

function bridge() {
  const calls: { name: string; request: unknown }[] = [];
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'ledger.get') {
      const scope = (request as { scope: string }).scope;
      return Promise.resolve((scope === 'relationship' ? fresh().relationship : fresh().ticket) as never);
    }
    return Promise.resolve({ ok: true } as never);
  };
  return { invoke, calls };
}

const item = (p: Probe): InboxItem => ({ probe: p, decision: decide(p, JIRA_ISSUES_SCHEMA, fresh(), () => true) });
const snapshotBlob = (text = SNAPSHOT): Blob => Object.assign(new Blob([text]), { name: 'jira-issues.json' });

async function open(text = SNAPSHOT) {
  const b = bridge();
  const engine = createEngine({
    invoke: b.invoke,
    evaluator: evaluatorFromTransport(createRowHost()),
    autoTick: false,
    now: () => 0,
    wait: () => Promise.resolve(),
  });
  const file = await engine.loadFile(snapshotBlob(text), 'jira-issues/1', {});
  return { engine, file, ...b };
}

const answers = (calls: { name: string; request: unknown }[]) =>
  calls.filter((c) => c.name === 'gate.recordAnswer' && !('withhold' in (c.request as object)));

describe('Agent Gate: the engine reads a Jira snapshot and answers about it', () => {
  it('loads the snapshot, hashes it, and shows only counts: records, Secret values, Sealed values', async () => {
    const { file } = await open();
    expect(file.summary.records).toBe(5);
    expect(file.summary.secretValues).toBeGreaterThan(0); // the assignees and reporters
    expect(file.summary.sealedValues).toBeGreaterThan(0); // summaries and descriptions
    expect(JSON.stringify(file.summary)).not.toContain(SENTINEL);
  });

  it('answers a Public count about issues for free: two are in progress', async () => {
    const { engine, calls } = await open();
    const it1 = item(probe('p1', PUBLIC_COUNT));
    expect(it1.decision).toEqual({ kind: 'release', costBits: 0 });
    engine.submit(it1, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)[0]?.request).toMatchObject({ probeId: 'p1', value: 2 }); // bucket index of 2 in [0,1,2,3,10]
  });

  it('answers a Secret exists() with one bit charged, and the value is a boolean', async () => {
    const { engine, calls } = await open();
    const it2 = item(probe('p2', SECRET_EXISTS));
    expect(it2.decision).toEqual({ kind: 'release', costBits: 1 });
    engine.submit(it2, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)[0]?.request).toMatchObject({ probeId: 'p2', value: false });
    expect(engine.statusOf('p2')?.costBits).toBe(1);
  });

  it('never evaluates a Sealed pick: the gate refused it, and the engine does not run what the gate refused', async () => {
    const { engine, calls } = await open();
    const refused = item(probe('p3', SEALED_PICK));
    expect(refused.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    engine.submit(refused, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)).toHaveLength(0);
  });

  it('I-1: no request to the backend holds a summary, a description, an account id or any issue text', async () => {
    const { engine, calls } = await open();
    for (const [id, text] of [['p1', PUBLIC_COUNT], ['p2', SECRET_EXISTS]] as const) engine.submit(item(probe(id, text)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    const wire = JSON.stringify(calls);
    expect(wire).not.toContain(SENTINEL);
    expect(wire).not.toContain('TASK-'); // not even an issue key of the data set
    for (const c of answers(calls)) expect(['boolean', 'number']).toContain(typeof (c.request as { value: unknown }).value);
  });

  it('withholds, rather than answering, when the file is not a tracker snapshot', async () => {
    const b = bridge();
    const engine = createEngine({
      invoke: b.invoke,
      evaluator: evaluatorFromTransport(createRowHost()),
      autoTick: false,
      now: () => 0,
      wait: () => Promise.resolve(),
    });
    const failure = await engine.loadFile(snapshotBlob(`${SENTINEL} not json`), 'jira-issues/1', {}).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain(SENTINEL);
    engine.submit(item(probe('p1', PUBLIC_COUNT)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(b.calls)).toHaveLength(0);
    expect(JSON.stringify(b.calls)).not.toContain(SENTINEL);
  });

  it('a probe asked before the page opened is answered once the snapshot is loaded (the queue)', async () => {
    const b = bridge();
    const engine = createEngine({
      invoke: b.invoke,
      evaluator: evaluatorFromTransport(createRowHost()),
      autoTick: false,
      now: () => 0,
      wait: () => Promise.resolve(),
    });
    // The probe sits in the backend inbox while the owner is away; the page opens, loads, then submits what is waiting.
    const waiting = item(probe('p1', PUBLIC_COUNT));
    await engine.loadFile(snapshotBlob(), 'jira-issues/1', {});
    engine.submit(waiting, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(b.calls)).toHaveLength(1);
  });
});
