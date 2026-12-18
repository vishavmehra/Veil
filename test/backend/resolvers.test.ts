import { describe, expect, it } from 'vitest';
import { INSPECTOR_PAGE_SIZE, OUTBOX_RETRY_MS, RESOLVER_NAMES } from '@veil/core';
import { HANDLERS } from '../../src/resolvers';
import { leafAt, headSigOk } from '../../src/resolvers/log';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { loadTranscript } from '../../src/state/records';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { onIssueEvent } from '../../src/triggers/issueEvents';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE } from './harness';

const HASH = 'b'.repeat(64);
/** `agent.next` answers with a probe or a diagnosis; the tests read both as optional. */
type Next = { probeText?: string; diagnosis?: string };

describe('resolver table (D-40)', () => {
  it('every name in the core table has a handler, and nothing else does', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual([...RESOLVER_NAMES].sort());
  });
});

describe('ledger.get and ledger.setBudget', () => {
  it('an administrator moves a budget; the move is an entry on the account; a non-administrator cannot', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgB } = await pair(a, b);
    const entry = await call(a, 'ledger.setBudget', { partner: orgB, scope: SCOPE, budgetBits: 7 });
    expect(entry.kind).toBe('budget-change');
    const account = await call(a, 'ledger.get', { partner: orgB, scope: SCOPE });
    expect(account.budgetBits).toBe(7);
    expect(account.entries.map((e) => e.kind)).toEqual(['budget-change']);

    a.platform.jira.admin = false;
    await expect(
      call(a, 'ledger.setBudget', { partner: orgB, scope: SCOPE, budgetBits: 99 }),
    ).rejects.toThrow();
    expect((await call(a, 'ledger.get', { partner: orgB, scope: SCOPE })).budgetBits).toBe(7);
  });

  it('rejects a malformed partner or scope', async () => {
    const a = makeSite('a');
    await expect(call(a, 'ledger.get', { partner: 'nope', scope: SCOPE })).rejects.toThrow();
    await expect(call(a, 'ledger.get', { partner: 'a'.repeat(32), scope: 'tickets/1' })).rejects.toThrow();
  });
});

describe('inspector', () => {
  it('timeline pages by INSPECTOR_PAGE_SIZE, oldest first, and the cursor continues where the page stopped', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    // Pairing already put its own `head` rows on the timeline (partner.confirm is a crossing, SEC-09).
    const paired = (await call(a, 'inspector.timeline', { partner: orgB, cursor: null })).items.length;
    const total = INSPECTOR_PAGE_SIZE + 2;
    for (let i = 0; i < total; i++) await ask(b, orgA, PUBLIC_PROBE);

    const first = await call(a, 'inspector.timeline', { partner: orgB, cursor: null });
    expect(first.items).toHaveLength(INSPECTOR_PAGE_SIZE);
    expect(first.next).not.toBeNull();
    const second = await call(a, 'inspector.timeline', { partner: orgB, cursor: first.next });
    expect(second.items).toHaveLength(paired + 2);
    expect(second.next).toBeNull();
    const ns = [...first.items, ...second.items].map((c) => c.n);
    expect(ns).toEqual([...ns].sort((x, y) => x - y));
    expect(new Set(ns).size).toBe(paired + total);
    await expect(call(a, 'inspector.timeline', { partner: orgB, cursor: 'x' })).rejects.toThrow(/cursor/);
  });

  it('export returns a chain that verifies, and refuses one that was edited in storage', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const id = await ask(b, orgA, SECRET_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH });

    const chain = await call(a, 'inspector.export', { partner: orgB, scope: SCOPE });
    expect(chain.length).toBeGreaterThanOrEqual(2);
    expect((await loadTranscript(a.deps, SCOPE)).length).toBe(chain.length);

    const key = K.tx(SCOPE, 0);
    const stored = await a.store.get<Record<string, unknown>>(key);
    if (stored === undefined) throw new Error('no transcript entry 0');
    await a.store.set(key, { ...stored, probeText: 'from requests return count() in buckets [0, 1]' });
    await expect(call(a, 'inspector.export', { partner: orgB, scope: SCOPE })).rejects.toThrow(
      /does not verify/,
    );
  });
});

describe('witness log from Jira events', () => {
  const created = { eventType: 'avi:jira:created:issue', issue: { id: '10001' }, atlassianId: 'acct-1' };
  const moved = {
    eventType: 'avi:jira:updated:issue',
    issue: { id: '10001' },
    changelog: { id: '555', items: [{ field: 'status' }] },
    atlassianId: 'acct-1',
  };

  it('one leaf per kind of change; the same event twice is one leaf; log.head moves and is signed', async () => {
    const s = makeSite('s');
    const empty = await call(s, 'log.head', {});
    expect(empty.size).toBe(0);

    expect(await onIssueEvent(s.deps, created)).toBe(1);
    expect(await onIssueEvent(s.deps, moved)).toBe(1);
    expect(await onIssueEvent(s.deps, moved)).toBe(0);

    const head = await call(s, 'log.head', {});
    expect(head.size).toBe(2);
    expect(headSigOk((await siteIdentity(s.deps)).signKeyHex, head)).toBe(true);
    expect((await leafAt(s.deps, 0))?.type).toBe('issue.created');
    expect((await leafAt(s.deps, 1))?.type).toBe('issue.transitioned');
  });

  it('a leaf holds ids and a salted digest, never the account id or the field values', async () => {
    const s = makeSite('s');
    const withValue = {
      ...moved,
      changelog: { id: '9', items: [{ field: 'status', toString: 'Secret Status Name' }] },
    };
    await onIssueEvent(s.deps, withValue);
    const leaf = await leafAt(s.deps, 0);
    const text = JSON.stringify(leaf);
    expect(text).not.toContain('acct-1');
    expect(text).not.toContain('Secret Status Name');
    expect(s.logs.join('\n')).not.toContain('Secret Status Name');
  });

  it('an event with no usable issue id, or no recognised change, adds nothing', async () => {
    const s = makeSite('s');
    expect(await onIssueEvent(s.deps, {})).toBe(0);
    expect(
      await onIssueEvent(s.deps, { issue: { id: 'has spaces!' }, eventType: 'avi:jira:created:issue' }),
    ).toBe(0);
    expect(
      await onIssueEvent(s.deps, {
        issue: { id: '1' },
        changelog: { id: '2', items: [{ field: 'summary' }] },
      }),
    ).toBe(0);
    expect((await call(s, 'log.head', {})).size).toBe(0);
  });
});

describe('heartbeat', () => {
  it('records that it ran and retries every partner outbox', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    a.down.value = true;
    await ask(b, orgA, PUBLIC_PROBE);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(0);

    a.down.value = false;
    b.clock.now += OUTBOX_RETRY_MS.max + 1;
    const result = await onHeartbeat(b.deps);
    expect(result.flushed).toBe(1);
    expect(await b.store.get(K.heartbeat)).toEqual({ v: 1, at: b.clock.now });
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(1);
  });
});

describe('agent.next', () => {
  it('first call is a probe from the pack; a probe already sent is not suggested again', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const one: Next = await call(b, 'agent.next', { scope: SCOPE });
    if (one.probeText === undefined) throw new Error('expected a probe');
    await call(b, 'probe.send', { partner: orgA, text: one.probeText, schemaId: 'har/1', scope: SCOPE });
    const two: Next = await call(b, 'agent.next', { scope: SCOPE });
    expect(two.probeText).toBeDefined();
    expect(two.probeText).not.toBe(one.probeText);
  });

  it('rejects a scope that is not a ticket', async () => {
    const b = makeSite('b');
    await expect(call(b, 'agent.next', { scope: 'relationship' })).rejects.toThrow();
    await expect(call(b, 'agent.next', { scope: 'whatever' })).rejects.toThrow();
  });

  it('runs to a diagnosis with no model: the planner alone is enough (the guided demo)', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    let diagnosis: string | undefined;
    for (let step = 0; step < 20 && diagnosis === undefined; step++) {
      const next: Next = await call(b, 'agent.next', { scope: SCOPE });
      if (next.diagnosis !== undefined) {
        diagnosis = next.diagnosis;
        break;
      }
      if (next.probeText === undefined) throw new Error('neither a probe nor a diagnosis');
      const id = (
        await call(b, 'probe.send', { partner: orgA, text: next.probeText, schemaId: 'har/1', scope: SCOPE })
      ).probeId;
      // The data owner's browser would evaluate; here the first value that fits the stored shape stands in for it.
      for (const value of [false, 0]) {
        if ((await call(a, 'gate.recordAnswer', { probeId: id, value, tick: 0, fileHash: HASH })).ok) break;
      }
    }
    expect(diagnosis).toBeDefined();
    expect(typeof JSON.parse(diagnosis ?? 'null')).toBe('object');
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries.length).toBeGreaterThan(0);
  });
});
