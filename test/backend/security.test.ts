// Security review fixes of 2026-12-17 (SEC-01, SEC-02, SEC-07, SEC-10). Each block fails without its fix.
import { describe, expect, it } from 'vitest';
import { COST_SAME_BITS, MAX_PENDING_PROBES } from '@veil/core';
import { receiveAnswer } from '../../src/resolvers/gate';
import { acceptPartnerHead, currentHead } from '../../src/resolvers/log';
import { siteIdentity, signHead } from '../../src/state/identity';
import { loadAccount } from '../../src/state/ledger';
import { getFlag, getPartner } from '../../src/state/partners';
import { loadOutProbe, loadPolicy, loadProbe } from '../../src/state/records';
import { ask, call, connect, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE, type Site } from './harness';

const HASH = 'a'.repeat(64);

async function paired(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a'); // data owner
  const b = makeSite('b'); // counterparty
  const { orgA, orgB } = await pair(a, b);
  return { a, b, orgA, orgB };
}

const policy = (budgetBits: number, labelOverrides?: Record<string, 'public' | 'secret' | 'sealed'>, schemaId = 'har/1') => ({
  scope: SCOPE,
  schemaId,
  budgetBits,
  ...(labelOverrides === undefined ? {} : { labelOverrides }),
});

describe('SEC-01: a policy save never silently lowers a label', () => {
  it("the portal's default accept keeps an administrator's label raise", async () => {
    const { a, b, orgA } = await paired();
    await call(a, 'gate.setPolicy', policy(16, { 'header.cookie': 'sealed' })); // the administrator
    a.platform.jira.admin = false;
    await call(a, 'gate.setPolicy', policy(16)); // the portal's default: no overrides
    expect((await loadPolicy(a.deps, SCOPE))?.labelOverrides).toEqual({ 'header.cookie': 'sealed' });
    const id = await ask(b, orgA, SECRET_PROBE); // same(first cookie, last cookie)
    expect((await loadProbe(a.deps, id))?.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
  });

  it('anyone may raise; raises from different saves are merged', async () => {
    const { a } = await paired();
    a.platform.jira.admin = false;
    await call(a, 'gate.setPolicy', policy(8, { 'header.cookie': 'sealed' }));
    await call(a, 'gate.setPolicy', policy(8, { status: 'secret' }));
    expect((await loadPolicy(a.deps, SCOPE))?.labelOverrides).toEqual({ 'header.cookie': 'sealed', status: 'secret' });
  });

  it('lowering an earlier override needs an administrator', async () => {
    const { a } = await paired();
    await call(a, 'gate.setPolicy', policy(16, { 'header.cookie': 'sealed' }));
    a.platform.jira.admin = false;
    await expect(call(a, 'gate.setPolicy', policy(16, { 'header.cookie': 'secret' }))).rejects.toThrow(/administrator/);
    expect((await loadPolicy(a.deps, SCOPE))?.labelOverrides).toEqual({ 'header.cookie': 'sealed' });
    a.platform.jira.admin = true;
    await call(a, 'gate.setPolicy', policy(16, { 'header.cookie': 'secret' }));
    expect((await loadPolicy(a.deps, SCOPE))?.labelOverrides).toEqual({ 'header.cookie': 'secret' });
  });

  it('changing the schema of a ticket needs an administrator', async () => {
    const { a } = await paired();
    await call(a, 'gate.setPolicy', policy(16, undefined, 'lines/1'));
    a.platform.jira.admin = false;
    await expect(call(a, 'gate.setPolicy', policy(16))).rejects.toThrow(/administrator/);
    expect((await loadPolicy(a.deps, SCOPE))?.schemaId).toBe('lines/1');
    a.platform.jira.admin = true;
    await expect(call(a, 'gate.setPolicy', policy(16))).resolves.toEqual({ ok: true });
  });
});

describe('SEC-02: a ticket answers one partner', () => {
  async function threeSites(): Promise<{ a: Site; b: Site; c: Site; orgA: string; orgB: string; orgC: string }> {
    const a = makeSite('a'); // data owner
    const b = makeSite('b'); // the ticket's partner
    const c = makeSite('c'); // another active partner of A
    const { orgA, orgB } = await pair(a, b);
    const { orgB: orgC } = await pair(a, c);
    connect(a, b, c);
    return { a, b, c, orgA, orgB, orgC };
  }

  it('the first partner to ask claims the ticket; another partner is refused and charged nothing', async () => {
    const { a, b, c, orgA, orgB, orgC } = await threeSites();
    const first = await ask(b, orgA, SECRET_PROBE);
    const other = await ask(c, orgA, SECRET_PROBE);
    expect((await loadProbe(a.deps, first))?.decision.kind).toBe('release');
    expect((await loadProbe(a.deps, other))?.decision).toMatchObject({ kind: 'refuse', rule: 'wrong-partner' });
    expect((await loadAccount(a.deps, orgC, SCOPE)).entries).toEqual([
      expect.objectContaining({ kind: 'refusal', costBits: 0, spentAfter: 0 }),
    ]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    // The refused partner is told the rule, and nothing can be answered for it.
    expect((await loadOutProbe(c.deps, other))?.rule).toBe('wrong-partner');
    expect(await call(a, 'gate.recordAnswer', { probeId: other, value: true, tick: 0, fileHash: HASH })).toEqual({
      ok: false,
    });
    // The same partner may ask about another ticket.
    const elsewhere = await ask(c, orgA, SECRET_PROBE, 'ticket:ACME-13');
    expect((await loadProbe(a.deps, elsewhere))?.decision.kind).toBe('release');
  });

  it('a probe whose signature fails does not claim the ticket', async () => {
    const { a, b, orgA, orgC } = await threeSites();
    const scope = 'ticket:ACME-14';
    const forged = {
      id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      text: SECRET_PROBE,
      schemaId: 'har/1',
      sender: orgC,
      sig: '0'.repeat(128),
    };
    expect(await call(a, 'gate.decide', { probe: forged, scope })).toMatchObject({ kind: 'refuse', rule: 'bad-signature' });
    const id = await ask(b, orgA, SECRET_PROBE, scope);
    expect((await loadProbe(a.deps, id))?.decision.kind).toBe('release');
  });
});

describe('SEC-07: at most MAX_PENDING_PROBES unanswered probes per ticket', () => {
  it('refuses the next probe as rate-limit until one is answered; refusals do not count', async () => {
    const { a, b, orgA } = await paired();
    await ask(b, orgA, SEALED_PROBE); // refused: not pending
    const ids: string[] = [];
    for (let i = 0; i < MAX_PENDING_PROBES; i++) ids.push(await ask(b, orgA, PUBLIC_PROBE));
    const over = await ask(b, orgA, PUBLIC_PROBE);
    expect((await loadProbe(a.deps, over))?.decision).toMatchObject({ kind: 'refuse', rule: 'rate-limit' });
    await call(a, 'gate.recordAnswer', { probeId: ids[0] ?? '', value: 1, tick: 0, fileHash: HASH });
    const next = await ask(b, orgA, PUBLIC_PROBE);
    expect((await loadProbe(a.deps, next))?.decision.kind).toBe('release');
  }, 60_000);
});

describe('SEC-10: a flagged partner cannot move its pin; the asker does not take the cost on trust', () => {
  it('after a fork is flagged, even a head that matches the pin is refused and the pin stays', async () => {
    const { a, b, orgB } = await paired();
    const head = await currentHead(b.deps); // B's real, signed head
    expect((await acceptPartnerHead(a.deps, orgB, head, undefined)).ok).toBe(true);
    const fork = signHead(await siteIdentity(b.deps), { org: orgB, size: head.size, root: '222', at: head.at });
    expect(await acceptPartnerHead(a.deps, orgB, fork, undefined)).toEqual({ ok: false, reason: 'root-mismatch' });
    expect(await getFlag(a.deps, orgB)).toBeDefined();
    expect(await acceptPartnerHead(a.deps, orgB, head, undefined)).toEqual({ ok: false, reason: 'flagged' });
    expect((await getPartner(a.deps, orgB))?.pinnedHead).toEqual(head);
  });

  it("records the asker's own cost for an answer, and logs a mismatch with the owner's claim", async () => {
    const { b, orgA } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE); // Public under the schema the asker knows: 0 bits
    expect(await receiveAnswer(b.deps, orgA, SCOPE, { probeId: id, value: 1, costBits: 7, tick: 0 })).toBe('ok');
    expect(await call(b, 'answers.list', { scope: SCOPE })).toEqual([
      { probeId: id, value: 1, costBits: 0, tick: 0, probeText: PUBLIC_PROBE },
    ]);
    const timeline = await call(b, 'inspector.timeline', { partner: orgA, cursor: null });
    expect(timeline.items.find((c) => c.kind === 'answer')?.costBits).toBe(0);
    expect(b.logs).toContain(JSON.stringify({ event: 'answer.cost_mismatch', probe: id, claimed: 7, recorded: 0 }));
  });

  it("accepts the owner's cost when an owner label raise explains it", async () => {
    const { a, b, orgA } = await paired();
    await call(a, 'gate.setPolicy', policy(16, { status: 'secret' }));
    const id = await ask(b, orgA, PUBLIC_PROBE); // four buckets over a Secret filter: 2 bits at the owner
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 1, tick: 0, fileHash: HASH })).toEqual({ ok: true });
    expect((await call(b, 'answers.list', { scope: SCOPE }))[0]?.costBits).toBe(2);
    expect(b.logs.some((l) => l.includes('answer.cost_mismatch'))).toBe(false);
  });
});
