// What the asking site learns about a question it sent and has no answer to, from its own records (task
// p0-asker-display). Seen live: the customer listed a question as Refused while the vendor's panel said it was "being
// answered". The panel reads the asker's timeline (`inspector.timeline`, the closed resolver table is unchanged); these
// tests run two real sites through the real inbound handlers and read it the way the panel does.
import { describe, expect, it } from 'vitest';
import type { Invoke } from '../../static/shared/bridge';
import { sentStatus } from '../../static/shared/asker-view';
import { HOSTILE_EMAIL } from '../../static/shared/demo';
import { loadCrossings } from '../../static/shared/received-bounds';
import { ask, call, makeSite, pair, PUBLIC_PROBE, type Site } from './harness';

/** The asking site's own `Invoke`, as the browser's bridge would reach it. */
const invokeOn = (site: Site): Invoke => ((name: never, request: never) => call(site, name, request)) as unknown as Invoke;

async function twoSites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

describe('the asking site, after the customer refuses a question', () => {
  it('holds the refusal as a crossing for that question, and the panel shows it as refused with the rule', async () => {
    const { asker, ownerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, HOSTILE_EMAIL);

    const timeline = await loadCrossings(invokeOn(asker), ownerOrg);
    const notice = timeline.filter((c) => c.kind === 'refusal' && c.ref === id);
    expect(notice).toHaveLength(1);
    expect(notice[0]?.costBits).toBe(0);
    // This site recorded the notice without the rule (the rule sits on the question's own record); the panel then reads
    // the rule the question's text earns, which is what the customer's gate decided from.
    expect(sentStatus({ id, text: HOSTILE_EMAIL }, timeline)).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it('lists no answer for it: answers.list is answers only, which is why the panel also reads the timeline', async () => {
    const { asker, ownerOrg } = await twoSites();
    await ask(asker, ownerOrg, HOSTILE_EMAIL);
    expect(await call(asker, 'answers.list', { scope: 'ticket:ACME-12' })).toEqual([]);
  });
});

describe('the asking site, while a question is undecided or declined', () => {
  it('is waiting while the customer has said nothing', async () => {
    const { asker, ownerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, PUBLIC_PROBE);
    const timeline = await loadCrossings(invokeOn(asker), ownerOrg);
    expect(sentStatus({ id, text: PUBLIC_PROBE }, timeline)).toEqual({ kind: 'waiting' });
  });

  it('is withheld when the customer declines a question the gate allowed (D-30), not refused', async () => {
    const { owner, asker, ownerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, PUBLIC_PROBE);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, withhold: true })).toEqual({ ok: true });
    const timeline = await loadCrossings(invokeOn(asker), ownerOrg);
    expect(sentStatus({ id, text: PUBLIC_PROBE }, timeline)).toEqual({ kind: 'withheld' });
  });
});
