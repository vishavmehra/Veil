// AT-10 on fakes, in virtual time: two paired sites, one probe, one answer. What can be shown without a network: nothing
// in either outbox waits (no retry back-off was needed), both sequence counters agree, both sites hold the other's
// signed head, and the worst-case wait the product itself builds in (the portal's 2 s inbox poll, the 2 s release tick,
// the vendor panel's 1 s answer poll) adds up to well under 10 s for any arrival time. What it cannot show: Forge
// invocation latency, which only a live run has. The matrix has the stopwatch script (AT-10, manual part).
// NOT shown here, because it does not exist: the second half of the criterion, "both witness logs record the transcript
// close". No code path writes a `transcript.closed` leaf; see the finding in the matrix.
import { TICK_MS, nextTickAt } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { K } from '../../src/state/keys';
import { getPartner } from '../../src/state/partners';
import portalSource from '../../static/portal/PortalApp.tsx?raw';
import panelSource from '../../static/panel/PanelApp.tsx?raw';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE } from '../backend/harness';
import { openDevice } from './support';

const INBOX_POLL_MS = 2000; // `usePoll(... 'probe.inbox' ..., 2000, ...)` in the portal: checked against the source below
const ANSWER_POLL_MS = 1000; // `await sleep(1000)` in `waitForAnswer` in the panel: checked against the source below
const ceilTo = (t: number, step: number): number => Math.ceil(t / step) * step;

describe('AT-10: a probe and its answer go round between two paired sites', () => {
  it('the polling intervals this arithmetic assumes are the ones in the screens', () => {
    // `settled: true` (live-check bug 9) keeps answered questions listed; the interval is what this test pins.
    expect(portalSource).toMatch(/forgeInvoke\('probe\.inbox', \{ scope(, settled: true)? \}\), 2000/);
    expect(panelSource).toMatch(/await sleep\(1000\)/);
  });

  for (const offset of [0, 1, 999, 1000, 1999]) {
    it(`arrival ${offset} ms into a poll window: the answer is visible to the vendor in under 10 s of virtual time`, async () => {
      const owner = makeSite('owner');
      const vendor = makeSite('vendor');
      const { orgA, orgB } = await pair(owner, vendor);
      const device = await openDevice(owner);

      const sentAt = ceilTo(vendor.clock.now, INBOX_POLL_MS) + offset;
      owner.clock.now = vendor.clock.now = sentAt;
      const id = await ask(vendor, orgA, PUBLIC_PROBE);

      // The owner's portal polls the inbox on its own 2 s grid and hands what it finds to the engine, which releases on the next tick.
      const polledAt = ceilTo(sentAt, INBOX_POLL_MS);
      const releasedAt = nextTickAt(polledAt, TICK_MS);
      owner.clock.now = vendor.clock.now = releasedAt;
      const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
      device.engine.submit(inbox.find((i) => i.probe.id === id) ?? (() => { throw new Error('the probe did not arrive'); })(), SCOPE);
      await device.engine.settled();
      await device.engine.tick(releasedAt);
      await device.engine.settled();

      // The vendor's panel looks for the answer once a second.
      const visibleAt = ceilTo(releasedAt, ANSWER_POLL_MS);
      expect((await call(vendor, 'answers.list', { scope: SCOPE })).map((a) => a.probeId)).toEqual([id]);
      expect(visibleAt - sentAt).toBeLessThan(10_000);
      expect(visibleAt - sentAt).toBeLessThanOrEqual(INBOX_POLL_MS + TICK_MS + ANSWER_POLL_MS);

      // Nothing waited for a retry on either side, and both counters agree.
      for (const [site, other] of [[owner, orgB], [vendor, orgA]] as const) {
        const rows = await site.store.list<{ delivered: boolean; failed?: boolean }>(K.outboxPrefix(other));
        expect(rows.filter((r) => !r.value.delivered), site.name).toEqual([]);
      }
      const atOwner = await getPartner(owner.deps, orgB);
      const atVendor = await getPartner(vendor.deps, orgA);
      expect(atOwner?.lastSeqIn).toBe(atVendor?.lastSeqOut); // everything the vendor sent, the owner accepted
      expect(atVendor?.lastSeqIn).toBe(atOwner?.lastSeqOut); // and the other way round
    });
  }

  it('both sites hold a signed head of the other and list the head that crossed (what "both logs" can mean today)', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA, orgB } = await pair(owner, vendor);
    const device = await openDevice(owner);
    const id = await ask(vendor, orgA, PUBLIC_PROBE);
    await device.drain(SCOPE);
    expect((await call(vendor, 'answers.list', { scope: SCOPE })).map((a) => a.probeId)).toEqual([id]);
    expect((await getPartner(owner.deps, orgB))?.pinnedHead).toBeDefined();
    expect((await getPartner(vendor.deps, orgA))?.pinnedHead).toBeDefined();
    for (const [site, partner] of [[owner, orgB], [vendor, orgA]] as const) {
      const kinds = (await call(site, 'inspector.timeline', { partner, cursor: null })).items.map((c) => c.kind);
      expect(kinds, site.name).toContain('head');
      expect(kinds, site.name).toContain(site === owner ? 'probe' : 'answer');
    }
  });
});
