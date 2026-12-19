// Which partner an outside agent's question goes to (owner request 2026-12-19 23:40 IST, D-249). On a site that ran the
// guided demo, the demo's supplier is this site itself over a loopback link. It is a partner on paper, so before this
// change a site with one real partner and the demo supplier had "two" partners, and every send that named none was
// refused. Now the demo supplier is skipped when a real partner exists, and used when it is the only one; the reply says
// who the question went to and why, what the standard rules expect, and what left the site.
import { describe, expect, it } from 'vitest';
import type { Deps } from '../../src/deps';
import { mcpListAnswers, mcpSendProbe } from '../../src/agent/mcp-tools';
import { HANDLERS } from '../../src/resolvers';
import { siteIdentity } from '../../src/state/identity';
import { LOOPBACK_URL, withLoopback } from '../../src/transport/loopback';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import { call, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE, type Site } from './harness';

const USER = { accountId: 'acc-1' };

const seed = (s: Site): void =>
  void s.platform.jira.issues.set('ACME-12', { key: 'ACME-12', summary: 'ACME-12', resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });

/** Pairs the site with its own loopback, the way the guided demo does; returns the wired deps and the site's own id. */
async function withDemoSupplier(site: Site): Promise<{ deps: Deps; self: string }> {
  const deps = withLoopback(site.deps, handleInboundGuarded);
  const self = (await siteIdentity(site.deps)).org;
  const run = HANDLERS['partner.join'] as (d: Deps, r: unknown, c: unknown) => Promise<unknown>;
  await run(deps, { code: '', inboundUrl: LOOPBACK_URL }, {});
  await (HANDLERS['partner.confirm'] as (d: Deps, r: unknown, c: unknown) => Promise<unknown>)(deps, { partner: self }, {});
  return { deps, self };
}

describe('veil-send-probe: the guided demo supplier does not count as a second partner', () => {
  it('with one real partner and the demo supplier, a send that names none goes to the real partner, and says so', async () => {
    const vendor = makeSite('vendor');
    const customer = makeSite('customer');
    const { orgB: customerOrg } = await pair(vendor, customer);
    await call(vendor, 'partner.setName', { partner: customerOrg, name: 'Harbor Bank' });
    seed(vendor);
    const { deps } = await withDemoSupplier(vendor);

    const r = await mcpSendProbe(deps, { scope: 'ACME-12', text: PUBLIC_PROBE }, USER);
    expect(r).toMatchObject({ ok: true, scope: SCOPE, to: { partner: customerOrg, name: 'Harbor Bank' }, chosen: 'only-partner' });
    if (!r.ok) throw new Error('send failed');
    expect(r.note).toContain('Harbor Bank');
    expect((await call(customer, 'probe.inbox', { scope: SCOPE })).map((i) => i.probe.id)).toEqual([r.probeId]);
  });

  it('with only the demo supplier, a send goes to it, named as the demo supplier', async () => {
    const solo = makeSite('solo');
    seed(solo);
    const { deps, self } = await withDemoSupplier(solo);
    const r = await mcpSendProbe(deps, { scope: 'ACME-12', text: PUBLIC_PROBE }, USER);
    expect(r).toMatchObject({ ok: true, to: { partner: self, name: 'Demo supplier (this site)' }, chosen: 'guided-demo' });
  });

  it('a named partner is used as named, with its display name', async () => {
    const vendor = makeSite('vendor');
    const customer = makeSite('customer');
    const { orgB: customerOrg } = await pair(vendor, customer);
    await call(vendor, 'partner.setName', { partner: customerOrg, name: 'Harbor Bank' });
    seed(vendor);
    const { deps } = await withDemoSupplier(vendor);
    const r = await mcpSendProbe(deps, { scope: 'ACME-12', text: PUBLIC_PROBE, partner: customerOrg }, USER);
    expect(r).toMatchObject({ ok: true, to: { partner: customerOrg, name: 'Harbor Bank' }, chosen: 'named' });
  });

  it('with two real partners it still asks, and lists each by name and id; the demo supplier is not offered', async () => {
    const hub = makeSite('hub');
    const one = makeSite('one');
    const two = makeSite('two');
    const { orgB: orgOne } = await pair(hub, one);
    const { orgB: orgTwo } = await pair(hub, two);
    await call(hub, 'partner.setName', { partner: orgOne, name: 'Harbor Bank' });
    seed(hub);
    const { deps, self } = await withDemoSupplier(hub);
    const r = await mcpSendProbe(deps, { scope: 'ACME-12', text: PUBLIC_PROBE }, USER);
    if (r.ok) throw new Error('should have asked which partner');
    expect(r.error).toContain('name one partner:');
    expect(r.error).toContain(`Harbor Bank (${orgOne})`);
    expect(r.error).toContain(orgTwo);
    expect(r.error).not.toContain(self);
  });
});

describe('veil-send-probe: the reply shows the crossing', () => {
  it("previews the standard rules' verdict from the text alone, without holding the send back", async () => {
    const vendor = makeSite('vendor');
    const customer = makeSite('customer');
    await pair(vendor, customer);
    seed(vendor);
    const pub = await mcpSendProbe(vendor.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    expect(pub).toMatchObject({ ok: true, preview: { verdict: 'release', costBits: 0, label: 'public' } });
    const sec = await mcpSendProbe(vendor.deps, { scope: SCOPE, text: SECRET_PROBE }, USER);
    expect(sec).toMatchObject({ ok: true, preview: { verdict: 'release', label: 'secret' } });
    const sealed = await mcpSendProbe(vendor.deps, { scope: SCOPE, text: SEALED_PROBE }, USER);
    expect(sealed).toMatchObject({ ok: true, preview: { verdict: 'refuse' } }); // still sent: the data owner's gate decides (I-2)
    expect((await call(customer, 'probe.inbox', { scope: SCOPE })).length).toBe(3);
  });

  it('says what left the site, and names exactly the fields it may say', async () => {
    const vendor = makeSite('vendor');
    const customer = makeSite('customer');
    await pair(vendor, customer);
    seed(vendor);
    const r = await mcpSendProbe(vendor.deps, { scope: SCOPE, text: PUBLIC_PROBE }, USER);
    if (!r.ok) throw new Error('send failed');
    expect(Object.keys(r).sort()).toEqual(['chosen', 'crossed', 'note', 'ok', 'preview', 'probeId', 'scope', 'to']);
    expect(r.crossed).toMatch(/sealed/i);
    expect(r.crossed).not.toContain(PUBLIC_PROBE); // the sentence describes the message; it does not repeat it
  });
});

describe('veil-list-answers: asks by name too', () => {
  it('when questions went to several partners, the refusal lists them by name', async () => {
    const hub = makeSite('hub');
    const one = makeSite('one');
    const two = makeSite('two');
    const { orgB: orgOne } = await pair(hub, one);
    const { orgB: orgTwo } = await pair(hub, two);
    await call(hub, 'partner.setName', { partner: orgOne, name: 'Harbor Bank' });
    seed(hub);
    await mcpSendProbe(hub.deps, { scope: SCOPE, text: PUBLIC_PROBE, partner: orgOne }, USER);
    await mcpSendProbe(hub.deps, { scope: SCOPE, text: PUBLIC_PROBE, partner: orgTwo }, USER);
    const r = await mcpListAnswers(hub.deps, { scope: SCOPE }, USER);
    if (r.ok) throw new Error('should have asked which partner');
    expect(r.error).toContain(`Harbor Bank (${orgOne})`);
    expect(r.error).toContain(orgTwo);
  });
});
