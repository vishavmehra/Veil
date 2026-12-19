// Partner query tools (task p1-rovo-mcp, roadmap P1 item 9). Two real sites through the real inbound handlers; the tools
// are called the way Atlassian's MCP endpoint would call the action functions: `(deps, payload, context)`.
// What must hold: a send through a tool is charged and recorded exactly like a send from the panel (I-2, I-3), a tool
// says only what it is allowed to say (I-1, I-6), and no tool works without a signed-in user.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSPECTOR_PAGE_SIZE, RESOLVER_NAMES } from '@veil/core';
import {
  mcpDraftProbeCheck,
  mcpListAnswers,
  mcpSendProbe,
  mcpVerifiedDates,
} from '../../src/agent/mcp-tools';
import { recordCrossing } from '../../src/state/records';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE, type Site } from './harness';

const USER = { accountId: 'acc-1' };
const HASH = 'b'.repeat(64);

// Security follow-up RV-08, RV-09: a tool that names a ticket now reads it as the signed-in person, so the ticket exists on the
// site that is called (the assertions below are as they were; see mcp-tools.followup.test.ts for the refusals).
const seedIssue = (s: Site, ...keys: string[]): void => {
  for (const key of keys) s.platform.jira.issues.set(key, { key, summary: key, resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
};

async function twoSites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  seedIssue(owner, 'ACME-12', 'CUST-7', 'CUST-8');
  seedIssue(asker, 'ACME-12');
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

const spent = async (owner: Site, askerOrg: string): Promise<number> =>
  (await call(owner, 'ledger.get', { partner: askerOrg, scope: SCOPE })).spentBits;

/** What a site's timeline for one partner says, without ids or times: kinds and costs in order. */
async function shape(site: Site, partner: string): Promise<string[]> {
  const page = await call(site, 'inspector.timeline', { partner, cursor: null });
  return page.items.map((c) => `${c.kind}:${c.costBits}:${c.rule ?? ''}`);
}

describe('veil-draft-probe-check: release or refuse, from the text and the schema alone', () => {
  it('a Public question is released at no cost, and says it is Public', () => {
    expect(mcpDraftProbeCheck({ text: PUBLIC_PROBE })).toMatchObject({
      ok: true,
      verdict: 'release',
      costBits: 0,
      label: 'public',
      schema: 'har/1',
    });
  });

  it('a Secret question is released with its price; a Sealed one is refused with the rule', () => {
    expect(mcpDraftProbeCheck({ text: SECRET_PROBE })).toMatchObject({ verdict: 'release', label: 'secret' });
    expect(mcpDraftProbeCheck({ text: SEALED_PROBE })).toMatchObject({ verdict: 'refuse', rule: 'sealed-dependency' });
  });

  it('text that is not a question is refused as a parse error, not thrown', () => {
    expect(mcpDraftProbeCheck({ text: 'show me the cookies' })).toMatchObject({ ok: true, verdict: 'refuse', rule: 'parse-error' });
  });

  it('always carries the note that the data owner decides for real', () => {
    const r = mcpDraftProbeCheck({ text: PUBLIC_PROBE });
    expect(r).toHaveProperty('note', expect.stringContaining("The data owner's gate decides for real"));
  });

  it('bad inputs come back as a failure the agent can read', () => {
    expect(mcpDraftProbeCheck({})).toEqual({ ok: false, error: 'mcp: text must be the probe text' });
    expect(mcpDraftProbeCheck({ text: PUBLIC_PROBE, schema: 'nope/9' })).toEqual({ ok: false, error: 'mcp: unknown schema' });
    expect(mcpDraftProbeCheck({ text: PUBLIC_PROBE, schema: '__proto__' })).toEqual({ ok: false, error: 'mcp: unknown schema' });
  });

  it('names exactly the fields it may say', () => {
    expect(Object.keys(mcpDraftProbeCheck({ text: SECRET_PROBE })).sort()).toEqual(['costBits', 'label', 'note', 'ok', 'schema', 'verdict']);
    expect(Object.keys(mcpDraftProbeCheck({ text: SEALED_PROBE })).sort()).toEqual(['detail', 'note', 'ok', 'rule', 'schema', 'verdict']);
  });
});

describe('veil-send-probe: the same path as the issue panel', () => {
  it('a send through the tool is charged by the data owner and appears in both timelines, like a panel send', async () => {
    const tool = await twoSites();
    const sent = await mcpSendProbe(tool.asker.deps, { scope: 'ACME-12', text: SECRET_PROBE }, USER);
    expect(sent).toMatchObject({ ok: true, scope: SCOPE });
    if (!sent.ok) throw new Error('send failed');

    const panel = await twoSites();
    await ask(panel.asker, panel.ownerOrg, SECRET_PROBE);

    // The data owner charged it (the draft check's price is the price paid), on the same account the panel path charges.
    const price = mcpDraftProbeCheck({ text: SECRET_PROBE });
    expect(price).toMatchObject({ verdict: 'release' });
    const bits = price.ok && price.verdict === 'release' ? price.costBits : -1;
    expect(bits).toBeGreaterThan(0);
    expect(await spent(tool.owner, tool.askerOrg)).toBe(bits);
    expect(await spent(tool.owner, tool.askerOrg)).toBe(await spent(panel.owner, panel.askerOrg));

    // Both sides recorded the crossing, and the timelines are the ones a panel send writes (I-3).
    const asked = await call(tool.asker, 'inspector.timeline', { partner: tool.ownerOrg, cursor: null });
    expect(asked.items.some((c) => c.kind === 'probe' && c.ref === sent.probeId)).toBe(true);
    const held = await call(tool.owner, 'inspector.timeline', { partner: tool.askerOrg, cursor: null });
    expect(held.items.find((c) => c.kind === 'probe' && c.ref === sent.probeId)?.costBits).toBe(bits);
    expect(await shape(tool.asker, tool.ownerOrg)).toEqual(await shape(panel.asker, panel.ownerOrg));
    expect(await shape(tool.owner, tool.askerOrg)).toEqual(await shape(panel.owner, panel.askerOrg));
  });

  it('the one active partner is the default; the agent can still name it', async () => {
    const { asker, ownerOrg, owner, askerOrg } = await twoSites();
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE, partner: ownerOrg }, USER)).toMatchObject({ ok: true });
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER)).toMatchObject({ ok: true });
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).length).toBe(2);
    expect(await spent(owner, askerOrg)).toBe(0); // Public questions cost nothing
  });

  it('with no partner paired, or several, it says what to do instead of guessing', async () => {
    const lonely = makeSite('lonely');
    seedIssue(lonely, 'ACME-12');
    expect(await mcpSendProbe(lonely.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER)).toEqual({
      ok: false,
      error: 'mcp: no active partner is paired with this site',
    });

    const hub = makeSite('hub');
    const one = makeSite('one');
    const two = makeSite('two');
    const { orgB: orgOne } = await pair(hub, one);
    const { orgB: orgTwo } = await pair(hub, two);
    seedIssue(hub, 'ACME-12');
    const r = await mcpSendProbe(hub.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('name one partner:') });
    if (r.ok) throw new Error('should have failed');
    expect(r.error).toContain(orgOne);
    expect(r.error).toContain(orgTwo);
    expect(await mcpSendProbe(hub.deps, { scope: SCOPE, text: PUBLIC_PROBE, partner: orgTwo }, USER)).toMatchObject({ ok: true });
  });

  it('refuses without a signed-in user, and nothing is sent or charged', async () => {
    const { asker, owner, askerOrg } = await twoSites();
    for (const context of [undefined, {}, { accountId: '' }, { accountId: 7 }]) {
      expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: SECRET_PROBE }, context)).toEqual({
        ok: false,
        error: 'mcp: this tool needs a signed-in user',
      });
    }
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
    expect(await spent(owner, askerOrg)).toBe(0);
  });

  // Live 2026-12-19: an outside MCP client's call arrived with the user only in `context.principal.accountId` (the Forge
  // function-arguments schema), so every tool that needs a user refused. The principal is set by the platform, never an input.
  it('reads the signed-in user from context.principal, as Forge sends it', async () => {
    const { asker } = await twoSites();
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: PUBLIC_PROBE }, { principal: { accountId: 'acc-1' } })).toMatchObject({ ok: true });
    expect(await mcpListAnswers(asker.deps, { scope: SCOPE }, { principal: { accountId: 'acc-1' } })).toMatchObject({ ok: true });
    for (const context of [{ principal: {} }, { principal: { accountId: '' } }, { principal: null }]) {
      expect(await mcpListAnswers(asker.deps, { scope: SCOPE }, context as never)).toEqual({ ok: false, error: 'mcp: this tool needs a signed-in user' });
    }
  });

  it('refuses a bad scope, partner or text before anything is sent', async () => {
    const { asker, owner } = await twoSites();
    const bad = async (payload: Record<string, unknown>): Promise<unknown> => mcpSendProbe(asker.deps, payload, USER);
    expect(await bad({ scope: 'relationship', text: PUBLIC_PROBE })).toMatchObject({ ok: false, error: expect.stringContaining('scope') });
    expect(await bad({ scope: 'x y', text: PUBLIC_PROBE })).toMatchObject({ ok: false });
    expect(await bad({ scope: SCOPE, text: PUBLIC_PROBE, partner: 'not-a-partner' })).toMatchObject({ ok: false, error: expect.stringContaining('partner') });
    expect(await bad({ scope: SCOPE, text: '   ' })).toMatchObject({ ok: false });
    expect(await bad({ scope: SCOPE, text: 42 })).toMatchObject({ ok: false });
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
  });

  it('a question that does not parse is turned back with the parser\'s reason, and is not sent', async () => {
    const { asker, owner } = await twoSites();
    const r = await mcpSendProbe(asker.deps, { scope: SCOPE, text: 'select * from cookies' }, USER);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^probe: /) });
    expect(await call(owner, 'probe.inbox', { scope: SCOPE })).toEqual([]);
  });

  it('a question the data owner refuses is still sent: the gate decides, and a refusal costs nothing (I-2)', async () => {
    const { asker, owner, askerOrg } = await twoSites();
    expect(await mcpSendProbe(asker.deps, { scope: SCOPE, text: SEALED_PROBE }, USER)).toMatchObject({ ok: true });
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.decision.kind)).toEqual(['refuse']);
    expect(await spent(owner, askerOrg)).toBe(0);
  });
});

describe('veil-list-answers: what already came back, and what did not', () => {
  it('lists the typed answer with its question, and nothing else from the record', async () => {
    const { owner, asker, ownerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, SECRET_PROBE);
    await call(owner, 'gate.recordAnswer', { probeId: id, value: true, tick: 3, fileHash: HASH });

    const r = await mcpListAnswers(asker.deps, { scope: 'ACME-12' }, USER);
    expect(r).toMatchObject({ ok: true, scope: SCOPE, unanswered: [] });
    if (!r.ok) throw new Error('list failed');
    expect(r.answers).toEqual([{ probeId: id, probeText: SECRET_PROBE, value: true, costBits: 1 }]);
    expect(JSON.stringify(r)).not.toContain(HASH); // the file's hash and the release tick stay on the record
    expect(r.notes.join(' ')).toContain('does not prove an answer is correct');
    expect(r.notes.join(' ')).toContain('ticket text and answers are sent to it'); // an outside agent is an outside model
  });

  it('shows a refused question as refused, with the rule, and a waiting one as sent', async () => {
    const { asker, owner, ownerOrg } = await twoSites();
    const refused = await ask(asker, ownerOrg, SEALED_PROBE);
    const waiting = await ask(asker, ownerOrg, PUBLIC_PROBE);
    const withheld = await ask(asker, ownerOrg, 'from requests where status == 401 return count() in buckets [0, 2, 9]');
    await call(owner, 'gate.recordAnswer', { probeId: withheld, withhold: true });

    const r = await mcpListAnswers(asker.deps, { scope: SCOPE }, USER);
    if (!r.ok) throw new Error('list failed');
    expect(r.answers).toEqual([]);
    const by = new Map(r.unanswered.map((u) => [u.probeId, u]));
    expect(by.get(refused)).toMatchObject({ status: 'refused', probeText: SEALED_PROBE });
    expect(by.get(waiting)).toMatchObject({ status: 'sent' });
    expect(by.get(withheld)).toMatchObject({ status: 'withheld' });
    expect(by.get(refused)?.rule).toBeTypeOf('string');
  });

  it('refuses without a signed-in user and on a bad scope', async () => {
    const { asker } = await twoSites();
    expect(await mcpListAnswers(asker.deps, { scope: SCOPE })).toEqual({ ok: false, error: 'mcp: this tool needs a signed-in user' });
    expect(await mcpListAnswers(asker.deps, { scope: 'relationship' }, USER)).toMatchObject({ ok: false });
    expect(await mcpListAnswers(asker.deps, {}, USER)).toMatchObject({ ok: false });
  });
});

describe('veil-verified-dates: what the customer site already holds', () => {
  const proof = (ref: string, days: number, milestoneRef = 'SUP-3', issueKey = 'CUST-7') =>
    ({ kind: 'proof', ref, costBits: 4, verifiedBound: { days, issueKey, milestoneRef } }) as const;

  it('lists the newest date per milestone, for one partner or all, with the limits that go with it', async () => {
    const { owner, ownerOrg, askerOrg } = await twoSites();
    await recordCrossing(owner.deps, askerOrg, proof('p1', 7));
    await recordCrossing(owner.deps, askerOrg, { kind: 'probe', ref: 'q1', costBits: 0 });
    await recordCrossing(owner.deps, askerOrg, proof('p2', 5)); // a later, tighter date for the same milestone
    await recordCrossing(owner.deps, askerOrg, proof('p3', 10, 'SUP-9', 'CUST-8'));
    owner.clock.now += 1000;

    const all = await mcpVerifiedDates(owner.deps, {}, USER);
    if (!all.ok) throw new Error('dates failed');
    expect(all.dates.map((d) => `${d.issueKey}:${d.milestoneRef}:${d.workingDays}`).sort()).toEqual(['CUST-7:SUP-3:5', 'CUST-8:SUP-9:10']);
    expect(all.dates.every((d) => d.partner === askerOrg && Number.isFinite(Date.parse(d.verifiedAt)))).toBe(true);
    expect(Object.keys(all.dates[0] ?? {}).sort()).toEqual(['issueKey', 'milestoneRef', 'partner', 'verifiedAt', 'workingDays']);
    const notes = all.notes.join(' ');
    expect(notes).toContain('not a delivery guarantee');
    expect(notes).toContain('assumes tasks can run in parallel');
    expect(notes).toContain('not production-secure');

    const named = await mcpVerifiedDates(owner.deps, { partner: askerOrg }, USER);
    expect(named).toEqual(all);
    const other = await mcpVerifiedDates(owner.deps, { partner: ownerOrg }, USER); // a site holds no dates from itself
    expect(other).toMatchObject({ ok: true, dates: [] });
  });

  it('says there is nothing yet, plainly', async () => {
    const { owner } = await twoSites();
    const r = await mcpVerifiedDates(owner.deps, {}, USER);
    expect(r).toMatchObject({ ok: true, dates: [] });
    if (r.ok) expect(r.notes.join(' ')).toContain('No verified date has arrived from this partner yet');
  });

  it('finds a date that sits beyond the first page of the timeline', async () => {
    const { owner, askerOrg } = await twoSites();
    for (let i = 0; i < INSPECTOR_PAGE_SIZE + 5; i++) await recordCrossing(owner.deps, askerOrg, { kind: 'probe', ref: `q${i}`, costBits: 0 });
    await recordCrossing(owner.deps, askerOrg, proof('late', 3));
    const r = await mcpVerifiedDates(owner.deps, { partner: askerOrg }, USER);
    expect(r).toMatchObject({ ok: true, dates: [expect.objectContaining({ workingDays: 3 })] });
  });

  it('refuses without a signed-in user, and a malformed partner id', async () => {
    const { owner } = await twoSites();
    expect(await mcpVerifiedDates(owner.deps, {})).toEqual({ ok: false, error: 'mcp: this tool needs a signed-in user' });
    expect(await mcpVerifiedDates(owner.deps, { partner: 'zz' }, USER)).toMatchObject({ ok: false, error: expect.stringContaining('partner') });
  });
});

describe('all four tools', () => {
  it('log their own name on failure and never the text, the ticket, the partner or the user', async () => {
    const { asker, ownerOrg } = await twoSites();
    await mcpSendProbe(asker.deps, { scope: SCOPE, text: SECRET_PROBE, partner: ownerOrg }, USER);
    await mcpSendProbe(asker.deps, { scope: SCOPE, text: 'select * from cookies' }, USER);
    await mcpListAnswers(asker.deps, { scope: 'relationship' }, USER);
    await mcpVerifiedDates(asker.deps, { partner: 'zz' }, USER);
    const logs = asker.logs.join('\n');
    expect(logs).toContain('mcp.tool_failed');
    for (const secret of ['acc-1', 'from requests', 'select * from', SCOPE, ownerOrg, 'cookie']) expect(logs).not.toContain(secret);
  });

  it('add no resolver name: they are action functions that call the existing table', () => {
    expect([...RESOLVER_NAMES].filter((n) => /mcp|tool|draft/i.test(n))).toEqual([]);
  });

  it('are exported by src/index.ts for the manifest to name', () => {
    const entry = readFileSync('src/index.ts', 'utf8');
    for (const h of ['mcpDraftProbeCheckHandler', 'mcpSendProbeHandler', 'mcpListAnswersHandler', 'mcpVerifiedDatesHandler']) {
      expect(entry, h).toMatch(new RegExp(`export const ${h}\\b`));
    }
  });
});
