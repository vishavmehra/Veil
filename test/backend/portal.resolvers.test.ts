// What the screens needed and the resolver table still allows (technical-doc §4.1): the data owner's decision to
// withhold a probe, carried on `gate.recordAnswer` as `{ probeId, withhold: true }`; the probe text on `answers.list`;
// the provider on `agent.next`; and the two resolvers added with the owner's approval on 2026-12-17, `partner.list`
// and `gate.getPolicy`. Everything here runs on the in-memory fakes; nothing is mocked above the platform adapters.
import { describe, expect, it } from 'vitest';
import {
  COST_SAME_BITS,
  DEFAULT_RELATIONSHIP_BUDGET_BITS,
  DEFAULT_TICKET_BUDGET_BITS,
  FINGERPRINT_CHARS,
  type ResolverResponse,
} from '@veil/core';
import { siteIdentity } from '../../src/state/identity';
import { loadAccount } from '../../src/state/ledger';
import { getPartner } from '../../src/state/partners';
import { loadOutProbe, loadProbe } from '../../src/state/records';
import { ask, call, connect, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE } from './harness';

const HASH = 'd'.repeat(64);
const ULID_UNKNOWN = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

type Site = ReturnType<typeof makeSite>;
/** The data owner's "no": the one extra form of `gate.recordAnswer`. */
const withhold = (site: Site, probeId: string) => call(site, 'gate.recordAnswer', { probeId, withhold: true });

describe('gate.recordAnswer with withhold (the data owner declines)', () => {
  async function released() {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const id = await ask(b, orgA, SECRET_PROBE);
    return { a, b, orgA, orgB, id };
  }

  it('withholds a released probe: no answer, the charge stands, nothing is deleted', async () => {
    const { a, b, orgB, id } = await released();
    const before = await loadAccount(a.deps, orgB, SCOPE);
    const mark = a.store.writes.length;
    expect(await withhold(a, id)).toEqual({ ok: true });

    expect((await loadProbe(a.deps, id))?.status).toBe('withheld');
    const after = await loadAccount(a.deps, orgB, SCOPE);
    expect(after.spentBits).toBe(COST_SAME_BITS);
    expect(after.entries).toEqual(before.entries); // I-2: no refund, no new entry, no rewrite
    expect((await loadAccount(a.deps, orgB, 'relationship')).spentBits).toBe(COST_SAME_BITS);
    expect(a.store.writes.slice(mark).filter((w) => w.op === 'delete')).toEqual([]);
    expect(a.store.writes.slice(mark).filter((w) => w.key.startsWith('ledger:'))).toEqual([]);

    // It leaves the inbox, cannot be answered afterwards, and the asker has nothing.
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toEqual([]);
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH })).toEqual(
      {
        ok: false,
      },
    );
    expect(await call(b, 'answers.list', { scope: SCOPE })).toEqual([]);
  });

  it('is a crossing (I-3): the owner timeline gets a row, and the asker is told through the existing control message', async () => {
    const { a, b, orgA, orgB, id } = await released();
    await withhold(a, id);

    // Pairing's own `head` rows (partner.confirm is a crossing, SEC-09) are not what this test is about.
    const mine = (await call(a, 'inspector.timeline', { partner: orgB, cursor: null })).items.filter(
      (c) => c.kind !== 'head',
    );
    expect(mine.map((c) => [c.kind, c.costBits])).toEqual([
      ['probe', COST_SAME_BITS],
      ['refusal', 0],
    ]);
    expect(mine[1]?.ref).toBe(id);

    expect((await loadOutProbe(b.deps, id))?.status).toBe('withheld');
    const theirs = (await call(b, 'inspector.timeline', { partner: orgA, cursor: null })).items.filter(
      (c) => c.kind !== 'head',
    );
    expect(theirs.map((c) => c.kind)).toEqual(['probe', 'refusal']);
  });

  it('a repeat is fine and does nothing more: no second notice, no second crossing', async () => {
    const { a, orgB, id } = await released();
    await withhold(a, id);
    const mark = a.store.writes.length;
    expect(await withhold(a, id)).toEqual({ ok: true });
    expect(a.store.writes.length).toBe(mark);
    const rows = (await call(a, 'inspector.timeline', { partner: orgB, cursor: null })).items;
    expect(rows.filter((c) => c.kind !== 'head')).toHaveLength(2);
  });

  it('cannot decline what is already closed: a refused probe, an answered probe, an unknown probe', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const refused = await ask(b, orgA, SEALED_PROBE);
    const answered = await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: answered, value: 1, tick: 0, fileHash: HASH });

    expect(await withhold(a, refused)).toEqual({ ok: false });
    expect((await loadProbe(a.deps, refused))?.status).toBe('refused');
    expect(await withhold(a, answered)).toEqual({ ok: false });
    expect((await loadProbe(a.deps, answered))?.status).toBe('answered');
    expect(await withhold(a, ULID_UNKNOWN)).toEqual({ ok: false });
    expect((await call(b, 'answers.list', { scope: SCOPE })).map((x) => x.probeId)).toEqual([answered]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries).toHaveLength(2); // one entry each: nothing added
  });

  it('rejects an id that is not a probe id', async () => {
    const a = makeSite('a');
    await expect(withhold(a, 'p1')).rejects.toThrow();
    await expect(withhold(a, '../etc')).rejects.toThrow();
  });
});

describe('answers.list carries the probe text', () => {
  it('on both sides, each answer next to the question it answers', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const secret = await ask(b, orgA, SECRET_PROBE);
    const pub = await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: secret, value: true, tick: 0, fileHash: HASH });
    await call(a, 'gate.recordAnswer', { probeId: pub, value: 2, tick: 1, fileHash: HASH });

    const expected = [
      { probeId: secret, value: true, costBits: COST_SAME_BITS, tick: 0, probeText: SECRET_PROBE },
      { probeId: pub, value: 2, costBits: 0, tick: 1, probeText: PUBLIC_PROBE },
    ];
    const key = (x: { probeId: string }): string => x.probeId;
    expect(
      (await call(b, 'answers.list', { scope: SCOPE })).sort((p, q) => key(p).localeCompare(key(q))),
    ).toEqual([...expected].sort((p, q) => key(p).localeCompare(key(q))));
    expect(await call(a, 'answers.list', { scope: SCOPE })).toHaveLength(2); // the owner sees the same two
  });

  it('a probe that was not answered has no entry, so no text appears without an answer', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    await ask(b, orgA, SECRET_PROBE);
    expect(await call(b, 'answers.list', { scope: SCOPE })).toEqual([]);
  });
});

describe('agent.next names the provider that was asked', () => {
  type Next = ResolverResponse<'agent.next'>;
  const DRAFT = 'from requests where status == 500 return count() in buckets [0, 1, 5]';
  const MODEL_KEY = 'test-key-not-a-secret';
  const replyWith = (probes: { text: string }[]) => ({
    status: 200,
    text: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ probes }) }] }),
  });

  /** An asker with a Claude key, whose model replies with `probes`, and a data owner that never answers. */
  async function withModel(reply: () => { status: number; text: string }) {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    b.env.ANTHROPIC_API_KEY = MODEL_KEY;
    b.env.VEIL_CLAUDE_MODEL = 'test-model';
    const toA = b.platform.http.responder;
    b.platform.http.responder = (req) =>
      req.url.startsWith('https://api.anthropic.com/') ? reply() : toA(req);
    return { a, b, orgA };
  }

  /** Asks the agent and sends what it proposes, until it stops or a model was asked. */
  async function runAgent(b: Awaited<ReturnType<typeof withModel>>['b'], orgA: string): Promise<Next[]> {
    const seen: Next[] = [];
    for (let step = 0; step < 30; step++) {
      const next = await call(b, 'agent.next', { scope: SCOPE });
      seen.push(next);
      if (next.provider !== 'none' || 'diagnosis' in next) break;
      await call(b, 'probe.send', { partner: orgA, text: next.probeText, schemaId: 'har/1', scope: SCOPE });
    }
    return seen;
  }

  it('with no model configured every answer says "none", and no request goes to a model', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const seen = await runAgent(b, orgA);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((n) => n.provider === 'none')).toBe(true);
    expect(seen.some((n) => 'diagnosis' in n)).toBe(true);
    expect(b.platform.http.sent.filter((r) => r.url.includes('anthropic'))).toEqual([]);
  });

  it('a usable draft from the model is returned with its provider', async () => {
    const { b, orgA } = await withModel(() => replyWith([{ text: DRAFT }]));
    const seen = await runAgent(b, orgA);
    expect(seen[seen.length - 1]).toEqual({ probeText: DRAFT, provider: 'claude' });
    expect(seen.slice(0, -1).every((n) => n.provider === 'none')).toBe(true); // the planner's own picks name no model
  });

  it('a model that was asked but gave nothing usable is still named, because the ticket text went to it', async () => {
    const { b, orgA } = await withModel(() => replyWith([]));
    const seen = await runAgent(b, orgA);
    const last = seen[seen.length - 1];
    expect(last && 'diagnosis' in last).toBe(true);
    expect(last?.provider).toBe('claude');
  });

  it('a model that fails falls back to the planner alone, and says "none"', async () => {
    const { b, orgA } = await withModel(() => ({ status: 500, text: '' }));
    const seen = await runAgent(b, orgA);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((n) => n.provider === 'none')).toBe(true);
  });

  it('the response never carries the key, the prompt or the model reply', async () => {
    const { b, orgA } = await withModel(() => replyWith([{ text: DRAFT }]));
    const text = JSON.stringify(await runAgent(b, orgA));
    expect(text).not.toContain(MODEL_KEY);
    expect(text).not.toContain('SYSTEM');
    expect(text).not.toContain('"content"');
    expect(b.logs.join('\n')).not.toContain(MODEL_KEY);
  });
});

describe('partner.list (owner approval 2026-12-17)', () => {
  it('before any pairing: nobody, and this site fingerprint', async () => {
    const a = makeSite('a');
    const list = await call(a, 'partner.list', {});
    expect(list.partners).toEqual([]);
    expect(list.fingerprint).toBe((await siteIdentity(a.deps)).fingerprint);
    expect(list.fingerprint).toHaveLength(FINGERPRINT_CHARS);
  });

  it('a paired partner shows the fingerprint that partner shows for itself, so the two people can compare (B-07)', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const onA = await call(a, 'partner.list', {});
    const onB = await call(b, 'partner.list', {});
    expect(onA.partners.map((p) => [p.id, p.state])).toEqual([[orgB, 'active']]);
    expect(onB.partners.map((p) => [p.id, p.state])).toEqual([[orgA, 'active']]);
    expect(onA.partners[0]?.fingerprint).toBe(onB.fingerprint); // what A reads for B is what B reads for itself
    expect(onB.partners[0]?.fingerprint).toBe(onA.fingerprint);
    expect(onA.partners[0]?.fingerprint).not.toBe(onA.fingerprint);
  });

  it('pairing states show as they are: pending until this site confirms', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const invite = await call(a, 'partner.invite', {});
    await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    const orgA = (await siteIdentity(a.deps)).org;
    const orgB = (await siteIdentity(b.deps)).org;
    expect((await call(b, 'partner.list', {})).partners.map((p) => [p.id, p.state])).toEqual([[orgA, 'pending']]);
    expect((await call(a, 'partner.list', {})).partners.map((p) => [p.id, p.state])).toEqual([[orgB, 'pending']]);
    await call(a, 'partner.confirm', { partner: orgB });
    expect((await call(a, 'partner.list', {})).partners.map((p) => p.state)).toEqual(['active']);
  });

  it('carries the relationship budget and what has been spent on it', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    expect((await call(a, 'partner.list', {})).partners[0]?.budget).toEqual({
      budgetBits: DEFAULT_RELATIONSHIP_BUDGET_BITS,
      spentBits: 0,
    });
    await ask(b, orgA, SECRET_PROBE);
    expect((await call(a, 'partner.list', {})).partners[0]?.budget).toEqual({
      budgetBits: DEFAULT_RELATIONSHIP_BUDGET_BITS,
      spentBits: COST_SAME_BITS,
    });
  });

  it('never carries a key, an address, a sequence number or a pairing code', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    await pair(a, b);
    const orgB = (await siteIdentity(b.deps)).org;
    const partner = await getPartner(a.deps, orgB);
    if (partner === undefined) throw new Error('partner not stored');
    const list = await call(a, 'partner.list', {});
    expect(Object.keys(list.partners[0] ?? {}).sort()).toEqual(['budget', 'fingerprint', 'id', 'name', 'state']);
    const text = JSON.stringify(list);
    for (const secret of [partner.signKey, partner.sealKey, partner.inboundUrl, 'webtrigger', 'lastSeq', 'signKey', 'sealKey']) {
      expect(text).not.toContain(secret);
    }
    const mine = await siteIdentity(a.deps);
    expect(text).not.toContain(mine.signKeyHex);
    expect(text).not.toContain(mine.sealKeyHex);
  });
});

describe('gate.getPolicy (owner approval 2026-12-17)', () => {
  it('with nothing saved: the defaults the gate applies, marked as not saved', async () => {
    const a = makeSite('a');
    expect(await call(a, 'gate.getPolicy', { scope: SCOPE })).toEqual({
      saved: false,
      schemaId: 'har/1',
      budgetBits: DEFAULT_TICKET_BUDGET_BITS,
      labelOverrides: {},
    });
  });

  it('reads back exactly what gate.setPolicy saved', async () => {
    const a = makeSite('a');
    await call(a, 'gate.setPolicy', {
      scope: SCOPE,
      schemaId: 'har/1',
      budgetBits: 8,
      labelOverrides: { status: 'secret' },
    });
    expect(await call(a, 'gate.getPolicy', { scope: SCOPE })).toEqual({
      saved: true,
      schemaId: 'har/1',
      budgetBits: 8,
      labelOverrides: { status: 'secret' },
    });
    // The policy of one ticket is not the policy of another.
    expect((await call(a, 'gate.getPolicy', { scope: 'ticket:ACME-13' })).saved).toBe(false);
  });

  it('only ticket scopes have a policy', async () => {
    const a = makeSite('a');
    await expect(call(a, 'gate.getPolicy', { scope: 'relationship' })).rejects.toThrow();
    await expect(call(a, 'gate.getPolicy', { scope: 'tickets/1' })).rejects.toThrow();
  });
});
