// Security follow-up RV-08 and RV-09, partner query tools. A tool call has no issue panel, so nothing tied the scope an
// outside agent names to a ticket the signed-in person may open:
//  - RV-09: `veil-list-answers` and `veil-verified-dates` answered for any ticket key on the site.
//  - RV-08: `veil-send-probe` sent as the site for any signed-in user, with no limit on how many.
// The tools now ask Jira, as the calling user, whether that person can see the ticket (the same read the issue panel's own
// rule rests on: a panel opens only on an issue its user can browse), answer one way for "not there" and "not allowed", fail
// closed when Jira cannot be asked, and cap outside-agent sends per site per hour (MCP_SENDS_PER_HOUR).
import { describe, expect, it } from 'vitest';
import { MCP_SENDS_PER_HOUR } from '@veil/core';
import { mcpListAnswers, mcpSendProbe, mcpVerifiedDates } from '../../src/agent/mcp-tools';
import { recordCrossing } from '../../src/state/records';
import { call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

const USER = { accountId: 'acc-1' };
const HOUR_MS = 3_600_000;
const NOT_VISIBLE = { ok: false, error: 'mcp: that ticket was not found, or you may not see it' };

const seedIssue = (s: Site, key: string): void => {
  s.platform.jira.issues.set(key, { key, summary: key, resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
};

async function twoSites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  seedIssue(asker, 'ACME-12');
  seedIssue(owner, 'ACME-12');
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

describe('veil-send-probe needs a ticket the caller may see (RV-08)', () => {
  it('refuses a ticket the person cannot browse, and one that does not exist, in the same words; nothing is sent', async () => {
    const { asker, owner } = await twoSites();
    asker.platform.jira.hiddenFromUser.add('ACME-12');
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER)).toEqual(NOT_VISIBLE);
    expect(await mcpSendProbe(asker.deps, { scope: 'GONE-1', text: PUBLIC_PROBE }, USER)).toEqual(NOT_VISIBLE);
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
  });

  it('reads the ticket as the person, never as the app', async () => {
    const { asker } = await twoSites();
    asker.platform.jira.reads.length = 0;
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER)).toMatchObject({ ok: true });
    expect(asker.platform.jira.reads).toEqual([{ key: 'ACME-12', as: 'user' }]);
  });

  it('fails closed when Jira cannot be asked: nothing is sent', async () => {
    const { asker, owner } = await twoSites();
    asker.platform.jira.getIssue = async () => {
      throw new Error('jira: issue read failed with status 503');
    };
    const r = await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^mcp: /) });
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
  });
});

describe('veil-send-probe tells a person who may not see the ticket nothing else (RV-08, the partner list)', () => {
  it('a hidden ticket is refused before the partners are named, even with several paired', async () => {
    const hub = makeSite('hub');
    const one = makeSite('one');
    const two = makeSite('two');
    const { orgB: orgOne } = await pair(hub, one);
    await pair(hub, two);
    hub.platform.jira.hiddenFromUser.add('ACME-12');
    seedIssue(hub, 'ACME-12');
    const r = await mcpSendProbe(hub.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(r).toEqual(NOT_VISIBLE);
    expect(JSON.stringify(r)).not.toContain(orgOne);
  });
});

describe('veil-send-probe is limited per site per hour (RV-08)', () => {
  it(`the ${MCP_SENDS_PER_HOUR + 1}th send in an hour is refused and tells the agent to ask a person; the next hour starts again`, async () => {
    const { asker, owner } = await twoSites();
    for (let i = 0; i < MCP_SENDS_PER_HOUR; i++) {
      expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER), `send ${i + 1}`).toMatchObject({ ok: true });
    }
    const over = await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(over).toMatchObject({ ok: false, error: expect.stringMatching(/^mcp: too many questions .* ask a person/) });
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).length).toBe(MCP_SENDS_PER_HOUR);

    asker.clock.now += HOUR_MS;
    owner.clock.now += HOUR_MS;
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER)).toMatchObject({ ok: true });
  }, 120_000);

  it('a refused request does not use up the allowance, and the panel path is not counted', async () => {
    const { asker } = await twoSites();
    for (let i = 0; i < MCP_SENDS_PER_HOUR; i++) {
      await mcpSendProbe(asker.deps, { scope: SCOPE, text: 'select * from cookies' }, USER); // does not parse: refused before anything is sent
      await mcpSendProbe(asker.deps, { scope: 'GONE-1', text: PUBLIC_PROBE }, USER); // not visible
    }
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: SECRET_PROBE }, USER)).toMatchObject({ ok: true });
  }, 120_000);
});

describe('the read tools need a ticket the caller may see (RV-09)', () => {
  it('veil-list-answers answers the same way for a hidden ticket and a missing one', async () => {
    const { asker } = await twoSites();
    asker.platform.jira.hiddenFromUser.add('ACME-12');
    expect(await mcpListAnswers(asker.deps, { scope: SCOPE }, USER)).toEqual(NOT_VISIBLE);
    expect(await mcpListAnswers(asker.deps, { scope: 'GONE-1' }, USER)).toEqual(NOT_VISIBLE);
    asker.platform.jira.hiddenFromUser.clear();
    expect(await mcpListAnswers(asker.deps, { scope: SCOPE }, USER)).toMatchObject({ ok: true });
  });

  it('veil-verified-dates leaves out the dates of tickets the person cannot see, and says nothing about them', async () => {
    const { owner, askerOrg } = await twoSites();
    seedIssue(owner, 'CUST-7');
    seedIssue(owner, 'CUST-8');
    const proof = (ref: string, days: number, milestoneRef: string, issueKey: string) =>
      ({ kind: 'proof', ref, costBits: 4, verifiedBound: { days, issueKey, milestoneRef } }) as const;
    await recordCrossing(owner.deps, askerOrg, proof('p1', 7, 'SUP-3', 'CUST-7'));
    await recordCrossing(owner.deps, askerOrg, proof('p2', 10, 'SUP-9', 'CUST-8'));
    owner.platform.jira.hiddenFromUser.add('CUST-8');

    const seen = await mcpVerifiedDates(owner.deps, {}, USER);
    if (!seen.ok) throw new Error(seen.error);
    expect(seen.dates.map((d) => d.issueKey)).toEqual(['CUST-7']);
    expect(JSON.stringify(seen)).not.toContain('CUST-8');

    owner.platform.jira.hiddenFromUser.add('CUST-7');
    const none = await mcpVerifiedDates(owner.deps, {}, USER);
    expect(none).toMatchObject({ ok: true, dates: [] });
    expect(JSON.stringify(none)).not.toMatch(/CUST-[78]/);
  });

  it('veil-verified-dates reads each ticket once, as the person', async () => {
    const { owner, askerOrg } = await twoSites();
    seedIssue(owner, 'CUST-7');
    for (const [i, ref] of ['SUP-3', 'SUP-4', 'SUP-5'].entries()) {
      await recordCrossing(owner.deps, askerOrg, { kind: 'proof', ref: `p${i}`, costBits: 4, verifiedBound: { days: 5, issueKey: 'CUST-7', milestoneRef: ref } });
    }
    owner.platform.jira.reads.length = 0;
    await mcpVerifiedDates(owner.deps, {}, USER);
    expect(owner.platform.jira.reads).toEqual([{ key: 'CUST-7', as: 'user' }]);
  });
});
