// Live check 3 (2026-12-19), N1: the Inspector's drawer said "The question text for this row is not in the transcript for
// this ticket." whenever the Ticket key filter was blank (data owner), and always on the asking side. It looked the row up
// in a transcript fetched for the filter's ticket, and the asking site keeps no transcript. `inspector.entry` finds what this
// site holds about one question row by the row's own id: the data owner's transcript entry, or the asker's own question as
// it sent it and the answer it received. Question text and typed answers only, never file data (I-1).
import { describe, expect, it } from 'vitest';
import { callResolver } from '../../src/resolvers';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE } from './harness';

const HASH = 'a'.repeat(64);

async function answered() {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA: ownerOrg, orgB: askerOrg } = await pair(owner, asker);
  const id = await ask(asker, ownerOrg, PUBLIC_PROBE);
  expect(await call(owner, 'gate.recordAnswer', { probeId: id, value: 2, tick: 1, fileHash: HASH })).toEqual({ ok: true });
  return { owner, asker, ownerOrg, askerOrg, id };
}

describe('inspector.entry on the data owner side, with no ticket filter', () => {
  it('returns the ticket and the transcript entry that holds the answer', async () => {
    const { owner, askerOrg, id } = await answered();
    const found = await call(owner, 'inspector.entry', { partner: askerOrg, ref: id });
    expect(found.ticket).toBe('ACME-12');
    expect(found.entry).toMatchObject({ probeId: id, probeText: PUBLIC_PROBE, answer: 2, decision: { kind: 'release' } });
    expect(found.sent).toBeUndefined();
  });

  it('returns the refused question with the gate\'s own decision', async () => {
    const owner = makeSite('owner');
    const asker = makeSite('asker');
    const { orgA: ownerOrg, orgB: askerOrg } = await pair(owner, asker);
    const id = await ask(asker, ownerOrg, SEALED_PROBE);
    const found = await call(owner, 'inspector.entry', { partner: askerOrg, ref: id });
    expect(found.entry).toMatchObject({ probeText: SEALED_PROBE, decision: { kind: 'refuse', rule: 'sealed-dependency' } });
    expect(found.entry?.answer).toBeUndefined();
  });
});

describe('inspector.entry on the asking side', () => {
  it('returns its own question as sent and the answer it received; it has no transcript entry', async () => {
    const { asker, ownerOrg, id } = await answered();
    expect(await call(asker, 'inspector.entry', { partner: ownerOrg, ref: id })).toEqual({
      ticket: 'ACME-12',
      sent: { probeText: PUBLIC_PROBE, answer: 2 },
    });
  });

  it('returns a refused question with no answer', async () => {
    const owner = makeSite('owner');
    const asker = makeSite('asker');
    const { orgA: ownerOrg } = await pair(owner, asker);
    const id = await ask(asker, ownerOrg, SEALED_PROBE);
    expect(await call(asker, 'inspector.entry', { partner: ownerOrg, ref: id })).toEqual({
      ticket: 'ACME-12',
      sent: { probeText: SEALED_PROBE },
    });
  });
});

describe('inspector.entry says nothing it should not', () => {
  it('nothing for a question of another partner, or a row that is not a question', async () => {
    const { owner, asker, ownerOrg, askerOrg, id } = await answered();
    expect(await call(owner, 'inspector.entry', { partner: ownerOrg, ref: id })).toEqual({});
    expect(await call(asker, 'inspector.entry', { partner: askerOrg, ref: id })).toEqual({});
    expect(await call(owner, 'inspector.entry', { partner: askerOrg, ref: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).toEqual({});
  });

  it('refuses a partner or a row id of the wrong shape', async () => {
    const { owner, askerOrg } = await answered();
    await expect(call(owner, 'inspector.entry', { partner: 'nope', ref: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).rejects.toThrow('inspector: bad');
    await expect(call(owner, 'inspector.entry', { partner: askerOrg, ref: 'probe:x' })).rejects.toThrow('inspector: bad');
    await expect(call(owner, 'inspector.entry', { partner: askerOrg, ref: SCOPE })).rejects.toThrow('inspector: bad');
  });

  it('a portal panel open on one request cannot read a question of another (SEC-04)', async () => {
    const { owner, askerOrg, id } = await answered();
    const other = { extension: { request: { key: 'OTHER-1' } } };
    await expect(callResolver(owner.deps, 'inspector.entry', { partner: askerOrg, ref: id }, other)).rejects.toThrow('scope:');
    const own = { extension: { request: { key: 'ACME-12' } } };
    expect((await callResolver(owner.deps, 'inspector.entry', { partner: askerOrg, ref: id }, own)).ticket).toBe('ACME-12');
  });
});
