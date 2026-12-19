// Live check 3 (2026-12-19), security finding. The Rovo action `veil-ask-probe` sent a question as this site for any ticket
// key it was given, with no check that the person running the agent may open that ticket and no hourly limit, while the
// MCP tool `veil-send-probe` had both (RV-08). The action now takes the same path as the MCP tool: a signed-in user from
// the call's context, one Jira read as that user, and the same per-site MCP_SENDS_PER_HOUR places, shared with MCP sends.
import { describe, expect, it } from 'vitest';
import { MCP_SENDS_PER_HOUR } from '@veil/core';
import { askProbeAction } from '../../src/agent/actions';
import { mcpSendProbe } from '../../src/agent/mcp-tools';
import { call, makeSite, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

const USER = { accountId: 'acc-1' };
const NOT_VISIBLE = 'mcp: that ticket was not found, or you may not see it';

const seedIssue = (s: Site, key: string): void => {
  s.platform.jira.issues.set(key, { key, summary: key, resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
};

async function twoSites(): Promise<{ owner: Site; asker: Site; ownerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA } = await pair(owner, asker);
  seedIssue(asker, 'ACME-12');
  seedIssue(owner, 'ACME-12');
  return { owner, asker, ownerOrg: orgA };
}

describe('veil-ask-probe (Rovo action) has the MCP send tool\'s checks', () => {
  it('sends for a person who may see the ticket, reading the ticket as that person', async () => {
    const { owner, asker, ownerOrg } = await twoSites();
    asker.platform.jira.reads.length = 0;
    const r = await askProbeAction(asker.deps, { partner: ownerOrg, scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(r.probeId).toMatch(/^[0-9A-Z]{26}$/);
    expect(asker.platform.jira.reads).toEqual([{ key: 'ACME-12', as: 'user' }]);
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).length).toBe(1);
  });

  it('refuses with no signed-in user, and for a ticket the person cannot see; nothing is sent', async () => {
    const { owner, asker, ownerOrg } = await twoSites();
    const ask = { partner: ownerOrg, scope: SCOPE, text: PUBLIC_PROBE };
    await expect(askProbeAction(asker.deps, ask)).rejects.toThrow('mcp: this tool needs a signed-in user');
    await expect(askProbeAction(asker.deps, ask, {})).rejects.toThrow('mcp: this tool needs a signed-in user');
    asker.platform.jira.hiddenFromUser.add('ACME-12');
    await expect(askProbeAction(asker.deps, ask, USER)).rejects.toThrow(NOT_VISIBLE);
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
  });

  it(`shares the ${MCP_SENDS_PER_HOUR} sends an hour with veil-send-probe`, async () => {
    const { owner, asker, ownerOrg } = await twoSites();
    for (let i = 0; i < MCP_SENDS_PER_HOUR - 1; i++) {
      expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER), `send ${i + 1}`).toMatchObject({ ok: true });
    }
    await askProbeAction(asker.deps, { partner: ownerOrg, scope: SCOPE, text: PUBLIC_PROBE }, USER); // the last place
    await expect(askProbeAction(asker.deps, { partner: ownerOrg, scope: SCOPE, text: PUBLIC_PROBE }, USER)).rejects.toThrow(
      /^mcp: too many questions .* ask a person/,
    );
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).length).toBe(MCP_SENDS_PER_HOUR);
  }, 120_000);
});
