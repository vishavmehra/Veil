// P2 Agent Gate over Confluence, on the backend fakes. The same gate, ledger and Inspector as for Jira and for files, with the
// `confluence-pages/1` schema: an outside agent's question about the owner's pages is typed from its text alone, charged, and
// later answered by the owner's browser with a bounded value. The backend never holds a page (I-1) and never imports the
// evaluator (I-2). Nothing above the platform adapters is mocked.
import { describe, expect, it } from 'vitest';
import { COST_EXISTS_BITS } from '@veil/core';
import { mcpDraftProbeCheck } from '../../src/agent/mcp-tools';
import { loadAccount } from '../../src/state/ledger';
import { loadProbe } from '../../src/state/records';
import { call, makeSite, pair } from './harness';
import type { Site } from './harness';

const SCOPE = 'ticket:AGENT-1';
const HASH = 'd'.repeat(64);

/** Public: the state of a page is a small fixed set, so a bucketed count of it is free. */
const PUBLIC_COUNT = 'from lines where state == "archived" return count() in buckets [0, 1, 2, 3, 10]';
/** Secret: which space a page is in. Whether any page is in one, costs one bit. */
const SECRET_EXISTS = 'from lines where space == "x" return exists() as bool';
/** Sealed: the title of a page. Never answerable, not even as a yes or no. */
const SEALED_TITLE = 'from lines where title == "x" return exists() as bool';
/** Sealed again: the labels of a page. */
const SEALED_LABELS = 'from lines where page_labels == "x" return exists() as bool';

async function sites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

const askPages = async (asker: Site, ownerOrg: string, text: string): Promise<string> =>
  (await call(asker, 'probe.send', { partner: ownerOrg, text, schemaId: 'confluence-pages/1', scope: SCOPE })).probeId;

const spent = async (owner: Site, askerOrg: string, scope = SCOPE): Promise<number> =>
  (await loadAccount(owner.deps, askerOrg, scope)).spentBits;

describe('Agent Gate over Confluence: the gate decides about pages from the probe text alone', () => {
  it('a Public question about page state is released free, and waits in the inbox for the owner\'s browser', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const id = await askPages(asker, ownerOrg, PUBLIC_COUNT);
    expect(await spent(owner, askerOrg)).toBe(0);
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toMatchObject([
      { probe: { id, schemaId: 'confluence-pages/1', text: PUBLIC_COUNT }, decision: { kind: 'release', costBits: 0 } },
    ]);
  });

  it('a Secret question about spaces is charged one bit on the ticket and on the relationship', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    await askPages(asker, ownerOrg, SECRET_EXISTS);
    expect(await spent(owner, askerOrg)).toBe(COST_EXISTS_BITS);
    expect(await spent(owner, askerOrg, 'relationship')).toBe(COST_EXISTS_BITS);
  });

  it('refuses a question that depends on a page title or its labels, and charges nothing', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    const title = await askPages(asker, ownerOrg, SEALED_TITLE);
    const labels = await askPages(asker, ownerOrg, SEALED_LABELS);
    expect(await spent(owner, askerOrg)).toBe(0);
    for (const id of [title, labels]) expect(await loadProbe(owner.deps, id)).toMatchObject({ status: 'refused' });
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.decision)).toEqual([
      { kind: 'refuse', rule: 'sealed-dependency', detail: expect.any(String) as string },
      { kind: 'refuse', rule: 'sealed-dependency', detail: expect.any(String) as string },
    ]);
  });

  it('a question about issues is not mistaken for a page question: the schema id travels with the probe', async () => {
    const { owner, asker, ownerOrg } = await sites();
    // `assignee` is a jira-issues/1 field. Against confluence-pages/1 it is unknown, so the gate refuses it.
    await askPages(asker, ownerOrg, 'from lines where assignee == "x" return exists() as bool');
    const [item] = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(item?.decision).toMatchObject({ kind: 'refuse', rule: 'unknown-field' });
  });

  it('a saved policy on confluence-pages/1 can raise a Public field to Secret, and cannot lower a Sealed one', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await sites();
    await expect(
      call(owner, 'gate.setPolicy', { scope: SCOPE, schemaId: 'confluence-pages/1', budgetBits: 8, labelOverrides: { title: 'public' } }),
    ).rejects.toThrow();
    await call(owner, 'gate.setPolicy', { scope: SCOPE, schemaId: 'confluence-pages/1', budgetBits: 8, labelOverrides: { state: 'secret' } });
    await askPages(asker, ownerOrg, PUBLIC_COUNT);
    expect(await spent(owner, askerOrg)).toBeGreaterThan(0);
  });
});

describe('Agent Gate over Confluence: the owner\'s browser answers, the backend records and relays', () => {
  it('records a bounded value for a released probe; the asker gets it with the question next to it', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askPages(asker, ownerOrg, PUBLIC_COUNT);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, value: 2, tick: 3, fileHash: HASH })).toEqual({ ok: true });
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([{ probeId: id, value: 2, costBits: 0, tick: 3, probeText: PUBLIC_COUNT }]);
  });

  it('a value that does not fit the shape the gate typed is not recorded (I-4), and a refused probe cannot be answered', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const paid = await askPages(asker, ownerOrg, SECRET_EXISTS);
    const refused = await askPages(asker, ownerOrg, SEALED_TITLE);
    expect(await call(owner, 'gate.recordAnswer', { probeId: paid, value: 'raw page title' as never, tick: 0, fileHash: HASH })).toEqual({ ok: false });
    expect(await call(owner, 'gate.recordAnswer', { probeId: refused, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: false });
    expect(await call(asker, 'answers.list', { scope: SCOPE })).toEqual([]);
  });

  it('a probe asked while no page is open waits for the owner, and nothing about a page is written to the logs', async () => {
    const { owner, asker, ownerOrg } = await sites();
    const id = await askPages(asker, ownerOrg, SECRET_EXISTS);
    owner.clock.now += 6 * 3_600_000;
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id)).toEqual([id]);
    await call(owner, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH });
    expect(JSON.stringify([...owner.logs, ...asker.logs])).not.toMatch(/page title|page text|accountId/i);
  });
});

describe('Agent Gate over Confluence: partner query tools reach it with no new code path', () => {
  it('the draft check prices and refuses page questions from the schema id alone', () => {
    expect(mcpDraftProbeCheck({ text: PUBLIC_COUNT, schema: 'confluence-pages/1' })).toMatchObject({ ok: true, verdict: 'release', costBits: 0 });
    expect(mcpDraftProbeCheck({ text: SECRET_EXISTS, schema: 'confluence-pages/1' })).toMatchObject({ verdict: 'release', costBits: COST_EXISTS_BITS });
    expect(mcpDraftProbeCheck({ text: SEALED_TITLE, schema: 'confluence-pages/1' })).toMatchObject({ verdict: 'refuse', rule: 'sealed-dependency' });
  });
});
