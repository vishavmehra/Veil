// SEC-04 (scope half): one resolver function serves every module, and the ticket scope used to come only from the
// payload. A panel open on one ticket could name another. The pre-hook in `callResolver` now takes the key from the
// Forge context (`context.extension`) when the call comes from an issue panel or a portal request panel, and refuses a
// payload that names a different ticket. The global page, the Rovo actions and the tests carry no such key.
import { describe, expect, it } from 'vitest';
import type { ResolverName, ResolverRequest } from '@veil/core';
import { callResolver } from '../../src/resolvers';
import { frameKeyOf } from '../../src/resolvers/frame';
import { ask, makeSite, pair, PUBLIC_PROBE, SECRET_PROBE, SCOPE, type Site } from './harness';

const issuePanel = { type: 'jira:issuePanel', issue: { id: '10001', key: 'ACME-12' }, project: { key: 'ACME' } };
const portalPanel = {
  type: 'jiraServiceManagement:portalRequestDetailPanel',
  request: { key: 'ACME-12', typeId: '7' },
  portal: { id: '1' },
};
const globalPage = { type: 'jira:globalPage', location: 'https://example.atlassian.net/jira/apps/x' };
const OTHER = 'ticket:ACME-99';

const via = <N extends ResolverName>(s: Site, name: N, req: ResolverRequest<N>, extension?: unknown) =>
  callResolver(s.deps, name, req, { accountId: 'acct-1', extension });

describe('frameKeyOf reads the ticket a frame is open on from the Forge context', () => {
  it('takes the request key of a portal panel; an issue panel is not bound (it names the partner\'s ticket)', () => {
    expect(frameKeyOf(portalPanel)).toBe('ACME-12');
    expect(frameKeyOf(issuePanel)).toBeUndefined();
  });

  it('has no key for the global page, a missing context or nonsense', () => {
    expect(frameKeyOf(globalPage)).toBeUndefined();
    expect(frameKeyOf(undefined)).toBeUndefined();
    expect(frameKeyOf('ACME-12')).toBeUndefined();
    expect(frameKeyOf({ issue: { key: 12 } })).toBeUndefined();
    expect(frameKeyOf({ issue: null })).toBeUndefined();
  });
});

describe.each([['a portal request panel', portalPanel]])('a call from %s', (_label, extension) => {
  it("works on the panel's own ticket and on the relationship account", async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgB } = await pair(a, b);
    expect(await via(a, 'probe.inbox', { scope: SCOPE }, extension)).toEqual([]);
    expect(await via(a, 'answers.list', { scope: SCOPE }, extension)).toEqual([]);
    expect((await via(a, 'ledger.get', { partner: orgB, scope: 'relationship' }, extension)).scope).toBe('relationship');
  });

  it('refuses a payload that names another ticket, whichever resolver carries it', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const attempts: Promise<unknown>[] = [
      via(a, 'probe.inbox', { scope: OTHER }, extension),
      via(a, 'answers.list', { scope: OTHER }, extension),
      via(a, 'ledger.get', { partner: orgB, scope: OTHER }, extension),
      via(a, 'ledger.setBudget', { partner: orgB, scope: OTHER, budgetBits: 8 }, extension),
      via(a, 'inspector.export', { partner: orgB, scope: OTHER }, extension),
      via(a, 'gate.setPolicy', { scope: OTHER, schemaId: 'har/1', budgetBits: 8 }, extension),
      via(b, 'agent.next', { scope: OTHER }, extension),
      via(b, 'probe.send', { partner: orgA, text: PUBLIC_PROBE, schemaId: 'har/1', scope: OTHER }, extension),
    ];
    for (const attempt of attempts) await expect(attempt).rejects.toThrow(/different ticket/);
    expect(await a.store.list('policy:')).toEqual([]); // and nothing was written on the way
  });

  it("refuses to answer or withhold a probe that belongs to another ticket's account", async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const mine = await ask(b, orgA, SECRET_PROBE, SCOPE);
    const theirs = await ask(b, orgA, SECRET_PROBE, OTHER);
    const hash = 'e'.repeat(64);
    await expect(via(a, 'gate.recordAnswer', { probeId: theirs, value: true, tick: 0, fileHash: hash }, extension)).rejects.toThrow(
      /different ticket/,
    );
    await expect(via(a, 'gate.recordAnswer', { probeId: theirs, withhold: true }, extension)).rejects.toThrow(/different ticket/);
    expect(await via(a, 'gate.recordAnswer', { probeId: mine, value: true, tick: 0, fileHash: hash }, extension)).toEqual({ ok: true });
  });

  it('a key that cannot be a ticket matches no scope at all', async () => {
    const a = makeSite('a');
    const odd = { ...(extension as object), request: { key: 'not a key' } };
    await expect(via(a, 'probe.inbox', { scope: SCOPE }, odd)).rejects.toThrow(/different ticket/);
  });
});

describe("the vendor's issue panel asks about the customer's ticket", () => {
  it('may name a ticket other than the issue it is open on (two sites, two keys)', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const { probeId } = await via(b, 'probe.send', { partner: orgA, text: PUBLIC_PROBE, schemaId: 'har/1', scope: OTHER }, issuePanel);
    expect(typeof probeId).toBe('string');
    expect(await via(b, 'answers.list', { scope: OTHER }, issuePanel)).toEqual([]);
  });
});

describe('a call from somewhere that has no ticket of its own', () => {
  it('the global page may name any ticket (its screens ask for the key)', async () => {
    const a = makeSite('a');
    expect(await via(a, 'probe.inbox', { scope: OTHER }, globalPage)).toEqual([]);
  });

  it('no extension at all (Rovo actions, tests) is not restricted', async () => {
    const a = makeSite('a');
    expect(await callResolver(a.deps, 'probe.inbox', { scope: OTHER }, {})).toEqual([]);
  });
});
