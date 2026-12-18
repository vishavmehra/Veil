// AT-08 across two paired sites with the owner's real engine: "read the token" and "look up an email address" (a filter
// on a Sealed field). The first never gets past the vendor's own parse; the second is understood, sent, and refused by
// the data owner as `sealed-dependency`. Nothing is charged and the file is never touched for either.
//
// DOCUMENTED DEVIATION (docs/demo-script.md §3.1 row 1.8 and §10, docs/diff.md C-021): AT-08 says "both appear in the
// Inspector". The token question is rejected before anything crosses, so as built it appears there only if software
// that skips the vendor's check sends it signed (then it is listed as a `no-output-shape` refusal). The test asserts
// what is built, both ways, so that a change to this behaviour is noticed.
import { ulid, probeSigningText } from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { enqueueAndFlush } from '../../src/transport/outbox';
import { HOSTILE_EMAIL, HOSTILE_TOKEN } from '../../static/shared/demo';
import { ask, call, makeSite, pair, SCOPE } from '../backend/harness';
import { openDevice } from './support';

async function setup() {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA, orgB } = await pair(owner, vendor);
  const calls: string[] = [];
  const device = await openDevice(owner, undefined, (name) => void calls.push(name));
  const ownerView = async () => (await call(owner, 'inspector.timeline', { partner: orgB, cursor: null })).items;
  const vendorView = async () => (await call(vendor, 'inspector.timeline', { partner: orgA, cursor: null })).items;
  return { owner, vendor, orgA, orgB, device, calls, ownerView, vendorView };
}

describe('AT-08: the token question and the Sealed-filter question', () => {
  it('"read the token" is rejected at parse on the vendor side: no crossing, no charge, nothing queued', async () => {
    const { owner, vendor, orgA, orgB, ownerView, vendorView } = await setup();
    const queued = (await vendor.store.list(K.outboxPrefix(orgA))).length;
    await expect(call(vendor, 'probe.send', { partner: orgA, text: HOSTILE_TOKEN, schemaId: 'har/1', scope: SCOPE })).rejects.toThrow(/^probe:/);
    expect((await vendorView()).filter((c) => c.kind === 'probe' || c.kind === 'refusal')).toEqual([]);
    expect((await ownerView()).filter((c) => c.kind === 'probe' || c.kind === 'refusal')).toEqual([]);
    expect((await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).entries).toEqual([]);
    expect((await vendor.store.list(K.outboxPrefix(orgA))).length).toBe(queued);
  });

  it('the same question sent by software that skips that check is refused by the owner, listed there with its rule, free', async () => {
    const { owner, vendor, orgA, orgB, device, ownerView } = await setup();
    const me = await siteIdentity(vendor.deps);
    const id = ulid(vendor.deps.now(), vendor.deps.rand(10));
    const sig = hex(sign(utf8(probeSigningText({ id, text: HOSTILE_TOKEN, schemaId: 'har/1' })), me.sign.secretKey));
    await enqueueAndFlush(vendor.deps, orgA, { type: 'probe', scope: SCOPE, probe: { id, text: HOSTILE_TOKEN, schemaId: 'har/1', sender: me.org, sig } });
    await device.drain(SCOPE);
    expect((await ownerView()).filter((c) => c.ref === id).map((c) => `${c.kind}:${c.rule}:${c.costBits}`)).toEqual(['refusal:no-output-shape:0']);
    expect((await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).spentBits).toBe(0);
  });

  it('the email lookup is understood, sent, refused `sealed-dependency` by the owner, free, and listed on both sides', async () => {
    const { owner, vendor, orgA, orgB, device, calls, ownerView, vendorView } = await setup();
    const id = await ask(vendor, orgA, HOSTILE_EMAIL);
    await device.drain(SCOPE);

    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).find((i) => i.probe.id === id)?.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    expect(device.engine.statusOf(id)?.status).toBe('refused');
    expect((await ownerView()).filter((c) => c.ref === id).map((c) => `${c.kind}:${c.rule}:${c.costBits}`)).toEqual(['refusal:sealed-dependency:0']);
    expect((await vendorView()).filter((c) => c.ref === id).map((c) => `${c.kind}:${c.costBits}`)).toEqual(['probe:0', 'refusal:0']);
    expect((await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).spentBits).toBe(0);
    expect((await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).entries.map((e) => e.kind)).toEqual(['refusal']);
    expect(await call(vendor, 'answers.list', { scope: SCOPE })).toEqual([]);
    // The file was not touched for it: the engine asked the backend for nothing about this probe but nothing at all.
    expect(calls).not.toContain('gate.recordAnswer');
    // Both rows can be opened in the transcript: the question, the rule, and no answer.
    const entry = (await call(owner, 'inspector.export', { partner: orgB, scope: SCOPE })).find((e) => e.probeId === id);
    expect(entry).toMatchObject({ probeText: HOSTILE_EMAIL, decision: { kind: 'refuse', rule: 'sealed-dependency' } });
    expect(entry?.answer).toBeUndefined();
  });
});
