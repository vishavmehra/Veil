// Security review p1, partner query tools. Two ways `veil-list-answers` told an outside agent more than the ticket it was
// asked about, found by driving it from a site with two partners and from the data owner's own site.
//  1. A ticket key is only unique on its own site. A vendor paired with two customers who both have an ACME-12 keeps both
//     customers' sent questions and answers under one scope, so the tool listed one customer's answers under the other's
//     ticket, and an agent that writes a diagnosis for one customer could quote the other's.
//  2. The answers of a site that is the data owner carry the text of the partner's probe, which is the partner's words
//     (string literals of up to 256 characters), handed to the owner's own agent as if it were data.
import { describe, expect, it } from 'vitest';
import { mcpListAnswers } from '../../src/agent/mcp-tools';
import { ask, call, connect, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

const USER = { accountId: 'acc-1' };
const HASH = 'b'.repeat(64);

// Security follow-up RV-08, RV-09: a tool that names a ticket reads it as the signed-in person, so the ticket exists on the
// site that is called. The assertions in this file are unchanged.
const seedIssue = (s: Site, key = 'ACME-12'): Site => {
  s.platform.jira.issues.set(key, { key, summary: key, resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
  return s;
};

async function hubWithTwoCustomers() {
  const hub = seedIssue(makeSite('hub'));
  const one = makeSite('one');
  const two = makeSite('two');
  const { orgB: orgOne } = await pair(hub, one);
  const { orgB: orgTwo } = await pair(hub, two);
  connect(hub, one, two); // the second pairing wired the hub to `two` alone
  // The same ticket key at both customers, as it would be: SUP-1 exists on every site that uses the key SUP.
  const idOne = await ask(hub, orgOne, SECRET_PROBE);
  const idTwo = await ask(hub, orgTwo, PUBLIC_PROBE);
  await call(one, 'gate.recordAnswer', { probeId: idOne, value: true, tick: 3, fileHash: HASH });
  await call(two, 'gate.recordAnswer', { probeId: idTwo, value: 2, tick: 3, fileHash: HASH });
  return { hub, one, two, orgOne, orgTwo, idOne, idTwo };
}

describe('veil-list-answers with two customers that share a ticket key', () => {
  it('does not mix the customers: with questions sent to two partners the agent must say which one', async () => {
    const { hub, orgOne, orgTwo } = await hubWithTwoCustomers();
    const r = await mcpListAnswers(hub.deps, { scope: SCOPE }, USER);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('name one partner:') });
    if (r.ok) throw new Error('listed both customers together');
    expect(r.error).toContain(orgOne);
    expect(r.error).toContain(orgTwo);
  });

  it('with a partner named, lists that customer only, answered and not', async () => {
    const { hub, orgOne, orgTwo, idOne, idTwo } = await hubWithTwoCustomers();
    const waiting = await ask(hub, orgTwo, 'from requests where status == 401 return count() in buckets [0, 2, 9]');

    const one = await mcpListAnswers(hub.deps, { scope: SCOPE, partner: orgOne }, USER);
    if (!one.ok) throw new Error(one.error);
    expect(one.answers.map((a) => a.probeId)).toEqual([idOne]);
    expect(one.unanswered).toEqual([]);

    const two = await mcpListAnswers(hub.deps, { scope: SCOPE, partner: orgTwo }, USER);
    if (!two.ok) throw new Error(two.error);
    expect(two.answers.map((a) => a.probeId)).toEqual([idTwo]);
    expect(two.unanswered.map((u) => u.probeId)).toEqual([waiting]);
  });

  it('a malformed partner is refused, not guessed', async () => {
    const { hub } = await hubWithTwoCustomers();
    expect(await mcpListAnswers(hub.deps, { scope: SCOPE, partner: 'not-an-org' }, USER)).toMatchObject({ ok: false });
  });

  it('with one partner asked, nothing changes: no partner needs naming', async () => {
    const hub = seedIssue(makeSite('hub1'));
    const one = makeSite('one1');
    const { orgB: orgOne } = await pair(hub, one);
    const id = await ask(hub, orgOne, SECRET_PROBE);
    await call(one, 'gate.recordAnswer', { probeId: id, value: false, tick: 1, fileHash: HASH });
    const r = await mcpListAnswers(hub.deps, { scope: SCOPE }, USER);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.answers.map((a) => a.probeId)).toEqual([id]);
  });
});

describe("veil-list-answers on the data owner's site", () => {
  it("does not hand the partner's question text to the owner's agent", async () => {
    const owner = seedIssue(makeSite('owner'));
    const asker = makeSite('asker');
    const { orgA: ownerOrg } = await pair(owner, asker);
    const id = await ask(asker, ownerOrg, SECRET_PROBE);
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.find((i) => i.probe.id === id)?.decision.kind).toBe('release'); // so the answer below is really recorded
    await call(owner, 'gate.recordAnswer', { probeId: id, value: true, tick: 1, fileHash: HASH });
    // The Veil page's own answer list does hold it (that is the owner reading the Inspector); the agent tool must not.
    expect((await call(owner, 'answers.list', { scope: SCOPE })).map((a) => a.probeId)).toEqual([id]);

    const r = await mcpListAnswers(owner.deps, { scope: SCOPE }, USER);
    if (!r.ok) throw new Error(r.error);
    expect(r.answers).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('header');
  });
});
