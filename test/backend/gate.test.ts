import { describe, expect, it } from 'vitest';
import { COST_SAME_BITS } from '@veil/core';
import { loadAccount } from '../../src/state/ledger';
import { loadProbe, loadTranscript } from '../../src/state/records';
import {
  ask,
  call,
  makeSite,
  pair,
  PUBLIC_PROBE,
  SCOPE,
  SEALED_PROBE,
  SECRET_PROBE,
  type Site,
} from './harness';

const HASH = 'a'.repeat(64);

async function paired(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a'); // data owner
  const b = makeSite('b'); // counterparty
  const { orgA, orgB } = await pair(a, b);
  return { a, b, orgA, orgB };
}

describe('gate: happy path', () => {
  it('a probe sent by B is decided and charged at A, and the answer reaches B', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);

    const inbox = await call(a, 'probe.inbox', { scope: SCOPE });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.probe.id).toBe(id);
    expect(inbox[0]?.decision).toEqual({ kind: 'release', costBits: COST_SAME_BITS });

    const ticket = await loadAccount(a.deps, orgB, SCOPE);
    const relationship = await loadAccount(a.deps, orgB, 'relationship');
    expect(ticket.spentBits).toBe(COST_SAME_BITS);
    expect(relationship.spentBits).toBe(COST_SAME_BITS);

    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH })).toEqual(
      { ok: true },
    );
    const answers = await call(b, 'answers.list', { scope: SCOPE });
    expect(answers).toEqual([{ probeId: id, value: true, costBits: COST_SAME_BITS, tick: 0, probeText: SECRET_PROBE }]);
  });

  it('a Public probe costs nothing and still leaves a ledger entry', async () => {
    const { a, b, orgA, orgB } = await paired();
    await ask(b, orgA, PUBLIC_PROBE);
    const ticket = await loadAccount(a.deps, orgB, SCOPE);
    expect(ticket.spentBits).toBe(0);
    expect(ticket.entries).toHaveLength(1);
    expect(ticket.entries[0]?.kind).toBe('probe');
  });
});

describe('gate: charged exactly once per probe id (D-38)', () => {
  it('gate.decide after receipt returns the same decision and charges nothing more', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SECRET_PROBE);
    const record = await loadProbe(a.deps, id);
    if (record === undefined) throw new Error('probe not stored');
    const again = await call(a, 'gate.decide', { probe: record.probe, scope: SCOPE });
    const third = await call(a, 'gate.decide', { probe: record.probe, scope: SCOPE });
    expect(again).toEqual(record.decision);
    expect(third).toEqual(record.decision);
    const ticket = await loadAccount(a.deps, orgB, SCOPE);
    expect(ticket.entries).toHaveLength(1);
    expect(ticket.spentBits).toBe(COST_SAME_BITS);
  });

  it('a budget-limited ticket stops charging: the probe over budget is refused and costs nothing', async () => {
    const { a, b, orgA, orgB } = await paired();
    await call(a, 'gate.setPolicy', { scope: SCOPE, schemaId: 'har/1', budgetBits: 1 });
    const first = await ask(b, orgA, SECRET_PROBE);
    // Same text again is a new probe id, so it is charged again, and the second bit does not fit.
    const second = await ask(b, orgA, SECRET_PROBE);
    const one = await loadProbe(a.deps, first);
    const two = await loadProbe(a.deps, second);
    expect(one?.decision.kind).toBe('release');
    expect(two?.decision).toMatchObject({ kind: 'refuse', rule: 'budget-exceeded' });
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(1);
  });
});

describe('gate: refusals are crossings (I-3)', () => {
  it('a refused probe writes a 0-bit refusal entry on both accounts, and the asker is told the rule', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, SEALED_PROBE);

    const record = await loadProbe(a.deps, id);
    expect(record?.status).toBe('refused');
    expect(record?.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });

    for (const scope of [SCOPE, 'relationship']) {
      const account = await loadAccount(a.deps, orgB, scope);
      expect(account.entries).toHaveLength(1);
      expect(account.entries[0]).toMatchObject({ kind: 'refusal', ref: id, costBits: 0, spentAfter: 0 });
    }
    const timeline = await call(a, 'inspector.timeline', { partner: orgB, cursor: null });
    // Pairing's own `head` rows (partner.confirm is a crossing, SEC-09) are not what this test is about.
    const notHead = <T extends { kind: string }>(items: T[]): T[] => items.filter((c) => c.kind !== 'head');
    expect(notHead(timeline.items).map((c) => [c.kind, c.rule])).toEqual([['refusal', 'sealed-dependency']]);

    // The asker's own timeline shows its probe and the refusal notice.
    const askerTimeline = await call(b, 'inspector.timeline', { partner: orgA, cursor: null });
    expect(notHead(askerTimeline.items).map((c) => c.kind)).toEqual(['probe', 'refusal']);
    expect(await call(a, 'probe.inbox', { scope: SCOPE })).toHaveLength(1);
  });

  it('a probe with a bad signature is refused as bad-signature and recorded, never evaluated', async () => {
    const { a, b, orgA } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE);
    const stored = await loadProbe(a.deps, id);
    if (stored === undefined) throw new Error('probe not stored');
    const forged = { ...stored.probe, id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' };
    const decision = await call(a, 'gate.decide', { probe: forged, scope: SCOPE });
    expect(decision).toMatchObject({ kind: 'refuse', rule: 'bad-signature' });
  });
});

describe('gate.recordAnswer validates against the stored shape (I-4)', () => {
  it('rejects a value outside the output shape, and the charge stands', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE); // four edges: indices 0..3
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 4, tick: 0, fileHash: HASH })).toEqual({
      ok: false,
    });
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: true, tick: 0, fileHash: HASH })).toEqual(
      { ok: false },
    );
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: [1], tick: 0, fileHash: HASH })).toEqual({
      ok: false,
    });
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 1, tick: -1, fileHash: HASH })).toEqual({
      ok: false,
    });
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 1, tick: 0, fileHash: 'nope' })).toEqual({
      ok: false,
    });
    expect(await call(b, 'answers.list', { scope: SCOPE })).toEqual([]);
    expect((await loadAccount(a.deps, orgB, SCOPE)).entries).toHaveLength(1);
  });

  it('accepts a value in range, once; the same value again is fine, another value is not', async () => {
    const { a, b, orgA } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE);
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 2, tick: 3, fileHash: HASH })).toEqual({
      ok: true,
    });
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 2, tick: 3, fileHash: HASH })).toEqual({
      ok: true,
    });
    expect(await call(a, 'gate.recordAnswer', { probeId: id, value: 3, tick: 3, fileHash: HASH })).toEqual({
      ok: false,
    });
    expect(await call(b, 'answers.list', { scope: SCOPE })).toHaveLength(1);
  });

  it('refuses to record an answer for a probe the gate refused, or one it never saw', async () => {
    const { a, b, orgA } = await paired();
    const refused = await ask(b, orgA, SEALED_PROBE);
    expect(
      await call(a, 'gate.recordAnswer', { probeId: refused, value: true, tick: 0, fileHash: HASH }),
    ).toEqual({ ok: false });
    expect(
      await call(a, 'gate.recordAnswer', {
        probeId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
        value: true,
        tick: 0,
        fileHash: HASH,
      }),
    ).toEqual({ ok: false });
  });

  it('the transcript chain verifies and exports, with the answer and the file hash', async () => {
    const { a, b, orgA, orgB } = await paired();
    const id = await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: id, value: 1, tick: 0, fileHash: HASH });
    const chain = await call(a, 'inspector.export', { partner: orgB, scope: SCOPE });
    expect(chain.map((e) => e.n)).toEqual([0, 1]);
    expect(chain[1]).toMatchObject({ probeId: id, answer: 1, fileHash: HASH, ticket: 'ACME-12' });
    expect(await loadTranscript(a.deps, SCOPE)).toHaveLength(2);
  });
});

describe('policy and budgets', () => {
  it('an override may raise a label but never lower one; an unknown field is refused', async () => {
    const { a } = await paired();
    await expect(
      call(a, 'gate.setPolicy', {
        scope: SCOPE,
        schemaId: 'har/1',
        budgetBits: 8,
        labelOverrides: { status: 'secret' },
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      call(a, 'gate.setPolicy', {
        scope: SCOPE,
        schemaId: 'har/1',
        budgetBits: 8,
        labelOverrides: { 'header.cookie': 'public' },
      }),
    ).rejects.toThrow(/raise/);
    await expect(
      call(a, 'gate.setPolicy', {
        scope: SCOPE,
        schemaId: 'har/1',
        budgetBits: 8,
        labelOverrides: { nope: 'secret' },
      }),
    ).rejects.toThrow(/field/);
    await expect(
      call(a, 'gate.setPolicy', { scope: SCOPE, schemaId: 'zip/9', budgetBits: 8 }),
    ).rejects.toThrow(/schema/);
  });

  it('a raised label makes a formerly Public probe cost bits', async () => {
    const { a, b, orgA, orgB } = await paired();
    await call(a, 'gate.setPolicy', {
      scope: SCOPE,
      schemaId: 'har/1',
      budgetBits: 16,
      labelOverrides: { status: 'secret' },
    });
    await ask(b, orgA, PUBLIC_PROBE);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBeGreaterThan(0);
  });

  it('ledger.setBudget is administrator-only and writes a budget-change entry', async () => {
    const { a, orgB } = await paired();
    a.platform.jira.admin = false;
    await expect(call(a, 'ledger.setBudget', { partner: orgB, scope: SCOPE, budgetBits: 4 })).rejects.toThrow(
      /administrator/,
    );
    a.platform.jira.admin = true;
    const entry = await call(a, 'ledger.setBudget', { partner: orgB, scope: SCOPE, budgetBits: 4 });
    expect(entry.kind).toBe('budget-change');
    expect((await call(a, 'ledger.get', { partner: orgB, scope: SCOPE })).budgetBits).toBe(4);
  });

  it('a bigger budget through setPolicy also needs an administrator', async () => {
    const { a } = await paired();
    a.platform.jira.admin = false;
    await expect(
      call(a, 'gate.setPolicy', { scope: SCOPE, schemaId: 'har/1', budgetBits: 64 }),
    ).rejects.toThrow(/administrator/);
    await expect(
      call(a, 'gate.setPolicy', { scope: SCOPE, schemaId: 'har/1', budgetBits: 8 }),
    ).resolves.toEqual({ ok: true });
  });
});
