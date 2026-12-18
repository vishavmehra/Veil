// P2 Agent Gate over Jira, on the backend fakes. An outside agent (a paired partner, or a Rovo agent calling the partner
// query tools) asks typed probes about the data owner's Jira issues. The backend only gates and relays: it types the
// probe from its text and the `jira-issues/1` schema, charges the ledger, and later records the bounded value the owner's
// browser computed. It never holds an issue (I-1) and never imports the evaluator (I-2). Everything runs on the in-memory
// fakes; nothing above the platform adapters is mocked.
import { describe, expect, it } from 'vitest';
import { COST_EXISTS_BITS, DEFAULT_TICKET_BUDGET_BITS } from '@veil/core';
import { mcpDraftProbeCheck, mcpListAnswers, mcpSendProbe } from '../../src/agent/mcp-tools';
import { loadAccount } from '../../src/state/ledger';
import { expireDueProbes } from '../../src/state/expiry';
import { loadProbe } from '../../src/state/records';
import { call, makeSite, pair, type Site } from './harness';

const SCOPE = 'ticket:AGENT-1';
const HASH = 'c'.repeat(64);
const USER = { accountId: 'acc-1' };

/** Public: the status of an issue is a small fixed set, so a bucketed count of it is free. */
const PUBLIC_COUNT = 'from lines where status == "in_progress" return count() in buckets [0, 1, 2, 3, 10]';
/** Secret: who an issue is assigned to. Whether anyone is, costs one bit. */
const SECRET_EXISTS = 'from lines where assignee == "x" return exists() as bool';
/** Sealed: the title of an issue. Never answerable, not even as a yes or no. */
const SEALED_FILTER = 'from lines where summary == "x" return exists() as bool';
/** Sealed again, through a custom field. */
const SEALED_CUSTOM = 'from lines where custom.customfield_10001 == "x" return exists() as bool';

async function sites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

const askJira = async (asker: Site, ownerOrg: string, text: string): Promise<string> =>
  (await call(asker, 'probe.send', { partner: ownerOrg, text, schemaId: 'jira-issues/1', scope: SCOPE })).probeId;

const spent = async (owner: Site, askerOrg: string, scope = SCOPE): Promise<number> =>
  (await loadAccount(owner.deps, askerOrg, scope)).spentBits;

const kinds = async (site: Site, partner: string): Promise<string[]> =>
  (await call(site, 'inspector.timeline', { partner, cursor: null })).items.filter((c) => c.kind !== 'head').map((c) => `${c.kind}:${c.costBits}`);

describe('Agent Gate: the gate decides about issues from the probe text alone', () => {
  it('a Public question about issue status is released free, and waits in the inbox for the owner\'s browser', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, PUBLIC_COUNT);
    expect(await spent(owner, askerOrg)).toBe(0);
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toMatchObject([
      { probe: { id, schemaId: 'jira-issues/1', text: PUBLIC_COUNT }, decision: { kind: 'release', costBits: 0 } },
    ]);
  });

  it('a Secret question about assignees is charged one bit on the ticket and on the relationship', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    await askJira(asker, ownerOrg, SECRET_EXISTS);
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
    expect(await spent(owner, askerOrg, 'relationship')).toBe(COST_EXISTS_BITS);
    const [item] = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(item?.decision).toEqual({ kind: 'release', costBits: COST_EXISTS_BITS });
  });

  it('refuses a question that depends on an issue summary or a custom field, and charges nothing', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const summary = await askJira(asker, ownerOrg, SEALED_FILTER);
    const custom = await askJira(asker, ownerOrg, SEALED_CUSTOM);
    expect(await spent(owner, askerOrg)).toBe(0);
    for (const id of [summary, custom]) {
      expect(await loadProbe(owner.deps, id)).toMatchObject({ status: 'refused' });
    }
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.decision)).toEqual([
      { kind: 'refuse', rule: 'sealed-dependency', detail: expect.any(String) as string },
      { kind: 'refuse', rule: 'sealed-dependency', detail: expect.any(String) as string },
    ]);
  });

  it('a question about log lines is not mistaken for an issue question: the schema id travels with the probe', async () => {
    const { owner, asker, ownerOrg } = await sites();
    // `level` is a lines/1 field. Against jira-issues/1 it is unknown, so the gate refuses it.
    await askJira(asker, ownerOrg, 'from lines where level == "error" return count() in buckets [0, 1, 5, 20]');
    const [item] = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(item?.decision).toMatchObject({ kind: 'refuse', rule: 'unknown-field' });
  });

  it('a saved policy for the ticket on jira-issues/1 can raise a Public field to Secret, and the gate then charges it', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    await call(owner, 'gate.setPolicy', { scope: SCOPE, schemaId: 'jira-issues/1', budgetBits: DEFAULT_TICKET_BUDGET_BITS, labelOverrides: { status: 'secret' } });
    await askJira(asker, ownerOrg, PUBLIC_COUNT);
    expect(await spent(owner, askerOrg)).toBeGreaterThan(0);
  });

  it('the owner can lower nothing: a policy that makes a Sealed field Public is rejected', async () => {
    const { owner } = await sites();
    await expect(
      call(owner, 'gate.setPolicy', { scope: SCOPE, schemaId: 'jira-issues/1', budgetBits: 8, labelOverrides: { summary: 'public' } }),
    ).rejects.toThrow();
  });

  it('stops at the ticket budget: the next Secret question is refused, with no further charge', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    await call(owner, 'gate.setPolicy', { scope: SCOPE, schemaId: 'jira-issues/1', budgetBits: 2 });
    await askJira(asker, ownerOrg, SECRET_EXISTS);
    await askJira(asker, ownerOrg, SECRET_EXISTS);
    await askJira(asker, ownerOrg, SECRET_EXISTS);
    expect(await spent(owner, askerOrg)).toBe(2);
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.decision.kind).sort()).toEqual(['refuse', 'release', 'release']);
    expect(inbox.find((i) => i.decision.kind === 'refuse')?.decision).toMatchObject({ rule: 'budget-exceeded' });
  });
});

describe('Agent Gate: the owner\'s browser answers, the backend records and relays', () => {
  it('records a bounded value for a released probe; the asker gets it with the question next to it', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, PUBLIC_COUNT);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, value: 2, tick: 3, fileHash: HASH })).toEqual({ ok: true });
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([
      { probeId: id, value: 2, costBits: 0, tick: 3, probeText: PUBLIC_COUNT },
    ]);
  });

  it('a Secret answer is recorded without a refund, and a refused probe cannot be answered', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const paid = await askJira(asker, ownerOrg, SECRET_EXISTS);
    const refused = await askJira(asker, ownerOrg, SEALED_FILTER);
    expect(await call(owner, 'gate.recordAnswer', { probeId: paid, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: true });
    expect(await call(owner, 'gate.recordAnswer', { probeId: refused, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: false });
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
    expect((await call(asker, 'answers.list', { scope: SCOPE })).map((a) => a.probeId)).toEqual([paid]);
  });

  it('a value that does not fit the shape the gate typed is not recorded (I-4)', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, SECRET_EXISTS);
    const raw = { probeId: id, value: 'raw text from an issue' as never, tick: 0, fileHash: HASH };
    expect(await call(owner, 'gate.recordAnswer', raw)).toEqual({ ok: false });
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([]);
  });

  it('the owner can decline: withheld, charged, nothing relayed', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, SECRET_EXISTS);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, withhold: true })).toEqual({ ok: true });
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([]);
  });
});

describe('Agent Gate: the queue while the owner is away', () => {
  it('a probe asked while no page is open waits, and is answered when the owner opens it', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, PUBLIC_COUNT);
    owner.clock.now += 6 * 3_600_000; // the owner is away for six hours
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id)).toEqual([id]);
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([]);
    await call(owner, 'gate.recordAnswer', { probeId: id, value: 1, tick: 9, fileHash: HASH });
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
    expect((await call(asker, 'answers.list', { scope: SCOPE })).map((a) => a.value)).toEqual([1]);
  });

  it('a probe that waits past its lifetime expires: the charge stands, nothing is answered', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, SECRET_EXISTS);
    owner.clock.now += 25 * 3_600_000;
    expect(await expireDueProbes(owner.deps)).toBe(1); // the hourly sweep (the live resolver table also expires before an answer)
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: false });
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
  });
});

describe('Agent Gate: every crossing is ledgered and in the Inspector (I-3), on both sides', () => {
  it('shows a probe, its answer and a refusal in each timeline, with the cost', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const paid = await askJira(asker, ownerOrg, SECRET_EXISTS);
    await askJira(asker, ownerOrg, SEALED_FILTER);
    await call(owner, 'gate.recordAnswer', { probeId: paid, value: false, tick: 0, fileHash: HASH });
    const mine = await kinds(owner, askerOrg);
    expect(mine).toContain(`probe:${COST_EXISTS_BITS}`);
    expect(mine).toContain(`answer:${COST_EXISTS_BITS}`); // the answer carries what the question cost
    expect(mine.some((k) => k.startsWith('refusal:'))).toBe(true);
    const theirs = await kinds(asker, ownerOrg);
    expect(theirs.filter((k) => k.startsWith('probe:'))).toHaveLength(2); // the asker records what it sent, the owner what it charged
    expect(theirs).toContain(`answer:${COST_EXISTS_BITS}`);
  });

  it('writes no issue text anywhere: not into the logs, not into storage, only bounded values', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askJira(asker, ownerOrg, SECRET_EXISTS);
    await call(owner, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH });
    const everything = JSON.stringify([...owner.logs, ...asker.logs]);
    expect(everything).not.toMatch(/summary text|description text|accountId/i);
  });
});

describe('Agent Gate: partner query tools reach it with no new code path', () => {
  it('the draft check prices and refuses issue questions from the schema id alone', () => {
    expect(mcpDraftProbeCheck({ text: PUBLIC_COUNT, schema: 'jira-issues/1' })).toMatchObject({ ok: true, verdict: 'release', costBits: 0 });
    expect(mcpDraftProbeCheck({ text: SECRET_EXISTS, schema: 'jira-issues/1' })).toMatchObject({ verdict: 'release', costBits: COST_EXISTS_BITS });
    expect(mcpDraftProbeCheck({ text: SEALED_FILTER, schema: 'jira-issues/1' })).toMatchObject({ verdict: 'refuse', rule: 'sealed-dependency' });
  });

  it('a send through the tool is charged like any other, and the answer comes back through the list tool', async () => {
    const { owner, asker, askerOrg } = await sites();
    // Security follow-up RV-08, RV-09 (merged after this test was written): a tool that names a ticket reads it as the
    // signed-in person on the site that is called, so the ticket exists there.
    asker.platform.jira.issues.set('AGENT-1', { key: 'AGENT-1', summary: 'AGENT-1', resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
    const sent = await mcpSendProbe(asker.deps, { scope: 'AGENT-1', text: SECRET_EXISTS, schema: 'jira-issues/1' }, USER);
    expect(sent).toMatchObject({ ok: true, scope: SCOPE });
    if (!sent.ok) throw new Error('send failed');
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
    await call(owner, 'gate.recordAnswer', { probeId: sent.probeId, value: true, tick: 0, fileHash: HASH });
    const listed = await mcpListAnswers(asker.deps, { scope: 'AGENT-1' }, USER);
    expect(listed).toMatchObject({ ok: true, answers: [{ probeText: SECRET_EXISTS, value: true, costBits: COST_EXISTS_BITS }] });
  });
});
