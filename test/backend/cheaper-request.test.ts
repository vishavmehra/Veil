// Least-disclosure request (design-doc §8.2, probe-language §9; owner approval 2026-12-18), end to end on two fake sites that
// talk through their real inbound handlers. The data owner asks the asker to send a cheaper form of a costly question; the
// request is a crossing (I-3) on both sites at 0 bits, carries a probe id and probe text only (I-1), is worked out without the
// file (I-2), refunds nothing (P-6), and the asker's site keeps it only after its own check.
import {
  HAR_SCHEMA,
  MAX_ENVELOPE_BYTES,
  isReject,
  lessDisclosing,
  parseEnvelope,
  ulid,
  type Crossing,
  type LedgerAccount,
  type ResolverName,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import { describe, expect, it } from 'vitest';
import { callResolver } from '../../src/resolvers';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadOutProbe, saveOutProbe } from '../../src/state/records';
import { readSealedBody } from '../../src/transport/body';
import { enqueueAndFlush } from '../../src/transport/outbox';
import { LOOPBACK_URL, withLoopback } from '../../src/transport/loopback';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import { handleInbound } from '../../src/webtrigger/inbound';
import { openDevice, SAMPLE_HAR } from '../acceptance/support';
import { ask, call, connect, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, type Site } from './harness';

/** Secret filter, four buckets: 2 bits. Its cheapest form is `exists()`, 1 bit. */
const COSTLY = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
const CHEAPEST = 'from requests where header("cookie") == "abc" return exists() as bool';
const OTHER_FORM = 'from requests where header("cookie") == "abc" return count() in buckets [0, 5]';

async function setup() {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA: orgOwner, orgB: orgVendor } = await pair(owner, vendor);
  const probeId = await ask(vendor, orgOwner, COSTLY);
  return { owner, vendor, orgOwner, orgVendor, probeId };
}

const timeline = async (s: Site, partner: string): Promise<Crossing[]> => (await call(s, 'inspector.timeline', { partner, cursor: null })).items;
const requests = async (s: Site, partner: string): Promise<Crossing[]> => (await timeline(s, partner)).filter((c) => c.kind === 'cheaper-request');
const account = (s: Site, partner: string, scope: string): Promise<LedgerAccount> => call(s, 'ledger.get', { partner, scope });

/** The decoded bodies `from` posted to `to` since `mark`, opened with `to`'s key. */
async function bodiesSince(from: Site, to: Site, mark: number): Promise<unknown[]> {
  const me = await siteIdentity(to.deps);
  return from.platform.http.sent.slice(mark).filter((r) => r.url === to.url).map((r) => {
    const env = parseEnvelope(r.body ?? '', MAX_ENVELOPE_BYTES);
    return isReject(env) ? r.body : readSealedBody(env, me);
  });
}

describe('the request crosses and both sites record it (I-3)', () => {
  it('the owner\'s pick is the cheapest form, sent as probe id and text only, and both Inspectors show it at 0 bits', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    const mark = owner.platform.http.sent.length;
    const sent = await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE });
    expect(sent).toEqual({ text: CHEAPEST, costBits: 1 });
    expect(sent.text).toBe(lessDisclosing(COSTLY, HAR_SCHEMA)[0]?.text);

    // What crossed: exactly one control envelope, and its body is the id of the asker's own question and one form of it.
    expect(await bodiesSince(owner, vendor, mark)).toEqual([
      { type: 'control', op: 'cheaper-request', data: { probeId, text: CHEAPEST } },
    ]);

    const there = await requests(vendor, orgOwner);
    const here = await requests(owner, orgVendor);
    expect(there).toHaveLength(1);
    expect(here).toHaveLength(1);
    for (const row of [...there, ...here]) {
      expect(row).toMatchObject({ kind: 'cheaper-request', ref: probeId, costBits: 0, requested: { text: CHEAPEST, costBits: 1 } });
      expect(Object.keys(row).sort()).toEqual(['at', 'costBits', 'kind', 'n', 'ref', 'requested']);
    }
  });

  it('writes a 0-bit cheaper-request entry on the ticket and relationship accounts of both sites, and charges nothing', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    const before = await account(owner, orgVendor, SCOPE);
    expect(before.spentBits).toBe(2); // the question itself, charged when it arrived
    await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE });
    for (const [site, partner] of [[owner, orgVendor], [vendor, orgOwner]] as const) {
      for (const scope of [SCOPE, 'relationship']) {
        const acct = await account(site, partner, scope);
        const entries = acct.entries.filter((e) => e.kind === 'cheaper-request');
        expect(entries.map((e) => [e.ref, e.costBits]), `${site.name} ${scope}`).toEqual([[probeId, 0]]);
        // I-3, both ways: the ledger entry has its Inspector row, of the same cost.
        const rows = await requests(site, partner);
        expect(rows.map((r) => [r.ref, r.costBits])).toEqual(entries.map((e) => [e.ref, e.costBits]));
      }
    }
    const after = await account(owner, orgVendor, SCOPE);
    expect(after.spentBits).toBe(before.spentBits); // nothing charged, nothing refunded
    expect(after.entries.slice(0, before.entries.length)).toEqual(before.entries); // only appended
  });

  it('sends nothing for the asker: the cheaper form is a suggestion until a person sends it through the gate', async () => {
    const { owner, vendor, orgOwner, probeId } = await setup();
    await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE });
    expect((await call(owner, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id)).toEqual([probeId]);
    // The person uses it: a new question, decided and charged by the owner's gate like any other.
    vendor.clock.now += 1000; // a person reads the suggestion first: the inbox sorts by arrival
    owner.clock.now += 1000;
    const second = await ask(vendor, orgOwner, CHEAPEST);
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.probe.id)).toEqual([probeId, second]);
    expect(inbox[1]?.decision).toMatchObject({ kind: 'release', costBits: 1 });
    expect((await account(owner, (await siteIdentity(vendor.deps)).org, SCOPE)).spentBits).toBe(3); // 2, then 1: no refund
  });

  it('works on the guided demo\'s one site, which plays both sides over loopback', async () => {
    const site = makeSite('solo');
    const deps = withLoopback(site.deps, handleInboundGuarded);
    const self = (await siteIdentity(site.deps)).org;
    const h = <N extends ResolverName>(name: N, req: ResolverRequest<N>): Promise<ResolverResponse<N>> => callResolver(deps, name, req, {});
    await h('partner.join', { code: '', inboundUrl: LOOPBACK_URL });
    await h('partner.confirm', { partner: self });
    const { probeId } = await h('probe.send', { partner: self, text: COSTLY, schemaId: 'har/1', scope: SCOPE });
    expect(await h('probe.askCheaper', { probeId, scope: SCOPE })).toEqual({ text: CHEAPEST, costBits: 1 });
    const rows = (await h('inspector.timeline', { partner: self, cursor: null })).items.filter((c) => c.kind === 'cheaper-request');
    expect(rows).toHaveLength(2); // sent and received, both on this one site
    expect(await site.store.get(K.cheaperOut(probeId))).toBeDefined();
    expect(await site.store.get(K.cheaperIn(probeId))).toBeDefined();
  });
});

describe('nothing about the file crosses (I-1, I-2)', () => {
  it('is the same request whether or not the owner has the file open, and whatever the file holds', async () => {
    const withFile = await setup();
    const device = await openDevice(withFile.owner, SAMPLE_HAR);
    await device.drain(SCOPE); // the costly question is answered from the real sample file...
    const later = await ask(withFile.vendor, withFile.orgOwner, COSTLY); // ...and the same question asked again is still open
    const withoutFile = await setup();

    const a = await call(withFile.owner, 'probe.askCheaper', { probeId: later, scope: SCOPE });
    const b = await call(withoutFile.owner, 'probe.askCheaper', { probeId: withoutFile.probeId, scope: SCOPE });
    expect(a).toEqual(b);
    const rowA = (await requests(withFile.vendor, withFile.orgOwner))[0];
    const rowB = (await requests(withoutFile.vendor, withoutFile.orgOwner))[0];
    expect(rowA?.requested).toEqual(rowB?.requested);
    // No string from the file is in what crossed, in the rows, or in either log.
    const marks = (SAMPLE_HAR.match(/VEILMARK[-\w]*/g) ?? []).slice(0, 20);
    expect(marks.length).toBeGreaterThan(0);
    const surfaces = [
      JSON.stringify(await bodiesSince(withFile.owner, withFile.vendor, 0)),
      JSON.stringify(await timeline(withFile.vendor, withFile.orgOwner)),
      JSON.stringify(await timeline(withFile.owner, withFile.orgVendor)),
      withFile.owner.logs.join('\n'),
      withFile.vendor.logs.join('\n'),
    ].join('\n');
    for (const m of marks) expect(surfaces).not.toContain(m);
    expect(withFile.owner.logs.join('\n')).not.toContain(CHEAPEST); // the log line names the question by id only
  });
});

describe('the data owner\'s side refuses what it cannot ask for', () => {
  it('a free question, a refused one, an answered one, one with no cheaper form, another ticket, a bad id', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    const free = await ask(vendor, orgOwner, PUBLIC_PROBE);
    const sealed = await ask(vendor, orgOwner, SEALED_PROBE);
    const minimal = await ask(vendor, orgOwner, CHEAPEST);
    const answered = await ask(vendor, orgOwner, COSTLY);
    expect(await call(owner, 'gate.recordAnswer', { probeId: answered, value: 1, tick: 1, fileHash: 'a'.repeat(64) })).toEqual({ ok: true });

    await expect(call(owner, 'probe.askCheaper', { probeId: free, scope: SCOPE })).rejects.toThrow('cheaper');
    await expect(call(owner, 'probe.askCheaper', { probeId: sealed, scope: SCOPE })).rejects.toThrow('cheaper');
    await expect(call(owner, 'probe.askCheaper', { probeId: answered, scope: SCOPE })).rejects.toThrow('no answer');
    await expect(call(owner, 'probe.askCheaper', { probeId: minimal, scope: SCOPE })).rejects.toThrow('no cheaper form');
    await expect(call(owner, 'probe.askCheaper', { probeId, scope: 'ticket:OTHER-1' })).rejects.toThrow('no such question');
    await expect(call(owner, 'probe.askCheaper', { probeId, scope: 'relationship' })).rejects.toThrow('bad');
    await expect(call(owner, 'probe.askCheaper', { probeId: 'not-an-id', scope: SCOPE })).rejects.toThrow('bad');
    await expect(call(owner, 'probe.askCheaper', { probeId: ulid(owner.clock.now, owner.deps.rand(10)), scope: SCOPE })).rejects.toThrow('no such question');
    expect(await requests(owner, orgVendor)).toEqual([]);
    expect(await requests(vendor, orgOwner)).toEqual([]);
    expect((await account(owner, orgVendor, SCOPE)).entries.some((e) => e.kind === 'cheaper-request')).toBe(false);
  });

  it('asks once per question: a second press is refused and writes nothing', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE });
    const mark = owner.platform.http.sent.length;
    await expect(call(owner, 'probe.askCheaper', { probeId, scope: SCOPE })).rejects.toThrow('already');
    expect(owner.platform.http.sent.length).toBe(mark);
    expect(await requests(owner, orgVendor)).toHaveLength(1);
    expect(await requests(vendor, orgOwner)).toHaveLength(1);
    expect((await account(owner, orgVendor, 'relationship')).entries.filter((e) => e.kind === 'cheaper-request')).toHaveLength(1);
  });

  it('acts only on the frame\'s own ticket when called from a portal panel (SEC-04)', async () => {
    const { owner, probeId } = await setup();
    const ctx = { extension: { request: { key: 'OTHER-9' } } };
    await expect(callResolver(owner.deps, 'probe.askCheaper', { probeId, scope: SCOPE }, ctx)).rejects.toThrow('scope');
    expect(await owner.store.get(K.cheaperOut(probeId))).toBeUndefined();
  });
});

describe('declining the question and asking for a cheaper form are independent; nothing is refunded', () => {
  it('ask, then decline: the asker holds both the request and the withheld notice; the charge stands', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE });
    expect(await call(owner, 'gate.recordAnswer', { probeId, withhold: true })).toEqual({ ok: true });
    expect((await loadOutProbe(vendor.deps, probeId))?.status).toBe('withheld');
    expect(await requests(vendor, orgOwner)).toHaveLength(1);
    expect((await account(owner, orgVendor, SCOPE)).spentBits).toBe(2);
  });

  it('decline, then ask: still accepted on both sides; the charge stands', async () => {
    const { owner, vendor, orgOwner, orgVendor, probeId } = await setup();
    await call(owner, 'gate.recordAnswer', { probeId, withhold: true });
    expect(await call(owner, 'probe.askCheaper', { probeId, scope: SCOPE })).toEqual({ text: CHEAPEST, costBits: 1 });
    expect(await requests(vendor, orgOwner)).toHaveLength(1);
    expect((await account(owner, orgVendor, SCOPE)).spentBits).toBe(2);
    expect((await account(vendor, orgOwner, SCOPE)).spentBits).toBe(0);
  });
});

describe('the asker\'s site checks what arrives and drops anything else', () => {
  /** Sends a hand-made request from the owner's site, through its real outbox and the vendor's real inbound handler. */
  const forge = (s: Awaited<ReturnType<typeof setup>>, data: Record<string, unknown>) =>
    enqueueAndFlush(s.owner.deps, s.orgVendor, { type: 'control', op: 'cheaper-request', data });
  const dropped = (s: Site): number => s.logs.filter((l) => l.includes('"inbound.dropped"') && l.includes('control-cheaper-request')).length;

  it.each([
    ['a free question that is not a form of the one asked', (id: string) => ({ probeId: id, text: PUBLIC_PROBE })],
    ['the question itself', (id: string) => ({ probeId: id, text: COSTLY })],
    ['text that does not parse', (id: string) => ({ probeId: id, text: 'return nonsense' })],
    ['a form with one character changed', (id: string) => ({ probeId: id, text: CHEAPEST.replace('abc', 'abd') })],
    ['empty text', (id: string) => ({ probeId: id, text: '' })],
    ['text over the probe length limit', (id: string) => ({ probeId: id, text: `${CHEAPEST}${' '.repeat(2_000)}` })],
    ['a field beyond probeId and text', (id: string) => ({ probeId: id, text: CHEAPEST, note: 'please' })],
    ['no text', (id: string) => ({ probeId: id })],
    ['a probe id that is not an id', () => ({ probeId: 'x', text: CHEAPEST })],
    ['a question this site never sent', () => ({ probeId: '01KCPQ0000000000000000000A', text: CHEAPEST })],
  ])('%s', async (_name, make) => {
    const s = await setup();
    await forge(s, make(s.probeId));
    expect(await requests(s.vendor, s.orgOwner)).toEqual([]);
    expect(dropped(s.vendor)).toBe(1);
    expect((await account(s.vendor, s.orgOwner, 'relationship')).entries).toEqual([]);
  });

  it('a question this site sent to another partner', async () => {
    const s = await setup();
    const third = makeSite('third');
    const { orgB: orgThird } = await pair(s.vendor, third);
    connect(s.owner, s.vendor, third);
    const elsewhere = await ask(s.vendor, orgThird, COSTLY);
    await forge(s, { probeId: elsewhere, text: CHEAPEST });
    expect(await requests(s.vendor, s.orgOwner)).toEqual([]);
    expect(dropped(s.vendor)).toBe(1);
  });

  it('a question that already has its answer', async () => {
    const s = await setup();
    const out = await loadOutProbe(s.vendor.deps, s.probeId);
    if (out === undefined) throw new Error('no out probe');
    await saveOutProbe(s.vendor.deps, { ...out, status: 'answered' });
    await forge(s, { probeId: s.probeId, text: CHEAPEST });
    expect(await requests(s.vendor, s.orgOwner)).toEqual([]);
  });

  it('a second request for the same question, even another valid form (one per question)', async () => {
    const s = await setup();
    await forge(s, { probeId: s.probeId, text: OTHER_FORM });
    await forge(s, { probeId: s.probeId, text: CHEAPEST });
    const rows = await requests(s.vendor, s.orgOwner);
    expect(rows.map((r) => r.requested)).toEqual([{ text: OTHER_FORM, costBits: 1 }]);
    expect(dropped(s.vendor)).toBe(1);
  });

  it('prices the form with its own schema, not the number the owner sent (the wire carries no cost)', async () => {
    const s = await setup();
    await forge(s, { probeId: s.probeId, text: OTHER_FORM, costBits: 0 }); // an extra field: dropped outright
    expect(await requests(s.vendor, s.orgOwner)).toEqual([]);
    await forge(s, { probeId: s.probeId, text: OTHER_FORM });
    expect((await requests(s.vendor, s.orgOwner))[0]?.requested?.costBits).toBe(1);
  });

  it('runs no handler for a request that fails the envelope checks, and runs a retried one once (P-11, D-33)', async () => {
    const s = await setup();
    const mark = s.owner.platform.http.sent.length;
    await call(s.owner, 'probe.askCheaper', { probeId: s.probeId, scope: SCOPE });
    const raw = s.owner.platform.http.sent.slice(mark).find((r) => r.url === s.vendor.url)?.body ?? '';
    expect(raw).not.toBe('');
    // Replayed as is: a duplicate, answered 2xx, no second row.
    expect((await handleInbound(s.vendor.deps, { method: 'POST', body: raw })).statusCode).toBe(200);
    // Signature broken: refused before any body is opened.
    const env = JSON.parse(raw) as { sig: string };
    const tampered = JSON.stringify({ ...env, sig: `${env.sig.slice(0, -1)}${env.sig.endsWith('0') ? '1' : '0'}` });
    expect((await handleInbound(s.vendor.deps, { method: 'POST', body: tampered })).statusCode).toBe(401);
    expect(await requests(s.vendor, s.orgOwner)).toHaveLength(1);
  });
});
