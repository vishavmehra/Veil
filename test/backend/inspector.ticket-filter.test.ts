// The Inspector's "Ticket key" filter (live-check bug 11). Seen live on veil-dev: with DEMO-2 typed, the table still listed
// rows of other tickets and other days, and today's rows were only reached through "Show more", because the key narrowed
// the transcript and the meter but not the timeline, and the timeline was paged before anything was filtered. The
// timeline now takes the ticket's scope and filters before paging. Two real sites, through the real inbound handlers.
import { INSPECTOR_PAGE_SIZE } from '@veil/core';
import type { Crossing } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { recordCrossing } from '../../src/state/records';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

const OTHER = 'ticket:ACME-99';
const HASH = 'a'.repeat(64);

async function page(site: Site, partner: string, scope?: string, cursor: string | null = null) {
  return call(site, 'inspector.timeline', { partner, cursor, ...(scope === undefined ? {} : { scope }) });
}
const refs = (items: readonly Crossing[]): string[] => [...new Set(items.map((c) => c.ref))].sort();

async function twoTickets() {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA: ownerOrg, orgB: askerOrg } = await pair(owner, asker);
  const mine = await ask(asker, ownerOrg, SECRET_PROBE); // on SCOPE, answered
  expect(await call(owner, 'gate.recordAnswer', { probeId: mine, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: true });
  const other = await ask(asker, ownerOrg, PUBLIC_PROBE, OTHER); // on another ticket
  return { owner, asker, ownerOrg, askerOrg, mine, other };
}

describe('inspector.timeline with a ticket scope', () => {
  it('lists only that ticket\'s question rows, on the owner\'s site and on the asker\'s', async () => {
    const { owner, asker, ownerOrg, askerOrg, mine, other } = await twoTickets();
    for (const [site, partner] of [[owner, askerOrg], [asker, ownerOrg]] as const) {
      const all = (await page(site, partner)).items;
      expect(all.some((c) => c.kind === 'head'), site.name).toBe(true);
      expect(refs(all).filter((r) => r === mine || r === other), site.name).toEqual([mine, other].sort());

      const one = await page(site, partner, SCOPE);
      expect(refs(one.items), site.name).toEqual([mine]);
      expect(one.items.map((c) => c.kind), site.name).toEqual(['probe', 'answer']);
      expect((await page(site, partner, OTHER)).items.map((c) => c.ref), site.name).toEqual([other]);
    }
  });

  it('keeps the ticket\'s closing row and a date received for its issue; leaves out rows of no ticket', async () => {
    const { owner, askerOrg, mine } = await twoTickets();
    await recordCrossing(owner.deps, askerOrg, { kind: 'closed', ref: SCOPE, costBits: 0 });
    await recordCrossing(owner.deps, askerOrg, {
      kind: 'proof',
      ref: 'proof-1',
      costBits: 0,
      verifiedBound: { days: 5, issueKey: 'ACME-12', milestoneRef: 'm-1' },
    });
    await recordCrossing(owner.deps, askerOrg, { kind: 'head', ref: '99', costBits: 0 });
    expect(refs((await page(owner, askerOrg, SCOPE)).items)).toEqual([mine, 'proof-1', SCOPE].sort());
    expect(refs((await page(owner, askerOrg, OTHER)).items)).not.toContain(SCOPE);
  });

  it('filters before paging: the ticket\'s rows are on the first page however many rows came before', async () => {
    const owner = makeSite('owner');
    const asker = makeSite('asker');
    const { orgA: ownerOrg } = await pair(owner, asker);
    for (let i = 0; i < INSPECTOR_PAGE_SIZE + 5; i++) await recordCrossing(asker.deps, ownerOrg, { kind: 'probe', ref: `old-${i}`, costBits: 0 });
    const mine = await ask(asker, ownerOrg, PUBLIC_PROBE);

    expect((await page(asker, ownerOrg)).items.some((c) => c.ref === mine)).toBe(false); // unfiltered: on a later page
    const one = await page(asker, ownerOrg, SCOPE);
    expect(one.items.map((c) => c.ref)).toContain(mine);
    expect(one.next).toBeNull();
  });

  it('refuses a scope that is not a ticket', async () => {
    const { owner, askerOrg } = await twoTickets();
    await expect(page(owner, askerOrg, 'relationship')).rejects.toThrow();
    await expect(page(owner, askerOrg, 'not a scope')).rejects.toThrow();
  });
});
