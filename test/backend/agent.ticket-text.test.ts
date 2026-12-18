// SEC-05 (agent half): `agent.next` named the data owner's ticket and read a local Jira issue of the same key as the
// app, then put its summary in the prompt. That issue may belong to anyone on this site and is a prompt-injection
// surface. Now ticket text reaches a model only when the call comes from the panel open on exactly that issue, and it
// is read as that user. A call with a person but no panel, and every Rovo run, sends none. A model always gets the
// pack, typed answers and the budget, and never anything from a file (I-6).
import { describe, expect, it } from 'vitest';
import { nextProbeAction } from '../../src/agent/actions';
import type { CallContext } from '../../src/deps';
import { call, makeSite, pair, SCOPE, type Site } from './harness';

const SUMMARY = 'Customer reports being logged out every few minutes. marker-7f3a91';
const MODEL_KEY = 'test-key-not-a-secret';
const DRAFT = 'from requests where status == 500 return count() in buckets [0, 1, 5]';
const panel = { type: 'jira:issuePanel', issue: { id: '10001', key: 'ACME-12' }, project: { key: 'ACME' } };

type Next = (b: Site) => Promise<{ probeText?: string; provider: string }>;

/** Walks the planner (the data owner never answers, so nothing separates) until it hands over to the model, and returns every request body the model saw. */
async function runUntilModel(next: Next): Promise<{ provider: string; toModel: string[]; b: Site }> {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA } = await pair(a, b);
  b.env.ANTHROPIC_API_KEY = MODEL_KEY;
  b.env.VEIL_CLAUDE_MODEL = 'test-model';
  b.platform.jira.issues.set('ACME-12', {
    key: 'ACME-12',
    summary: SUMMARY,
    resolved: false,
    remainingSeconds: null,
    blockedBy: [],
    blocks: [],
  });
  const toModel: string[] = [];
  const toA = b.platform.http.responder;
  b.platform.http.responder = (req) => {
    if (!req.url.startsWith('https://api.anthropic.com/')) return toA(req);
    toModel.push(req.body ?? '');
    return {
      status: 200,
      text: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ probes: [{ text: DRAFT }] }) }] }),
    };
  };
  let provider = 'none';
  for (let step = 0; step < 30 && provider === 'none'; step++) {
    const n = await next(b);
    provider = n.provider;
    if (provider === 'none' && n.probeText !== undefined) {
      await call(b, 'probe.send', { partner: orgA, text: n.probeText, schemaId: 'har/1', scope: SCOPE });
    }
  }
  expect(provider).toBe('claude'); // the model was asked, so the checks below are not vacuous
  expect(toModel.length).toBeGreaterThan(0);
  return { provider, toModel, b };
}

const viaResolver =
  (ctx: CallContext): Next =>
  (b) =>
    call(b, 'agent.next', { scope: SCOPE }, ctx);

describe('what ticket text a model may see from agent.next (SEC-05)', () => {
  it('sends none to a person whose call does not come from the panel open on that ticket', async () => {
    const { toModel, b } = await runUntilModel(viaResolver({ accountId: 'acct-1' }));
    for (const body of toModel) expect(body).not.toContain('marker-7f3a91');
    expect(b.platform.jira.reads).toEqual([]);
  });

  it('sends none from a Rovo run', async () => {
    // the action's declared type hides `provider`; the value agent.next returns still carries it
    const { toModel, b } = await runUntilModel(
      (s) => nextProbeAction(s.deps, { scope: SCOPE }) as ReturnType<Next>,
    );
    for (const body of toModel) expect(body).not.toContain('marker-7f3a91');
    expect(b.platform.jira.reads).toEqual([]);
  });

  it('sends the summary of the ticket the panel is open on, read as that user', async () => {
    const { toModel, b } = await runUntilModel(viaResolver({ accountId: 'acct-1', extension: panel }));
    expect(toModel.some((body) => body.includes('marker-7f3a91'))).toBe(true);
    expect(b.platform.jira.reads.length).toBeGreaterThan(0);
    expect(b.platform.jira.reads.every((r) => r.as === 'user')).toBe(true);
  });

  it("reads only the panel's own issue, never the scope's key (two sites: the vendor's issue asks about the customer's ticket)", async () => {
    const other = { type: 'jira:issuePanel', issue: { id: '10002', key: 'ACME-99' } };
    const { toModel, b } = await runUntilModel(viaResolver({ accountId: 'acct-1', extension: other }));
    for (const body of toModel) expect(body).not.toContain('marker-7f3a91');
    expect(b.platform.jira.reads.length).toBeGreaterThan(0);
    expect(b.platform.jira.reads.every((r) => r.key === 'ACME-99' && r.as === 'user')).toBe(true);
  });
});
