// Live check 2 (2026-12-18), bug 2: a question the customer's side withheld was listed in its Inspector as "Question
// refused", while the transcript said it was released. A withheld answer is not a refusal: the gate allowed and charged the
// question, and no answer was sent (D-30). The crossing `markWithheld` writes, and the one the asker writes when it hears of
// it, now say so; a refusal stays a refusal. The charge is unchanged either way (I-2): no refund exists.
import { describe, expect, it } from 'vitest';
import { COST_SAME_BITS } from '@veil/core';
import { HOSTILE_EMAIL } from '../../static/shared/demo';
import { loadAccount } from '../../src/state/ledger';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

async function twoSites(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA, orgB } = await pair(owner, asker);
  return { owner, asker, ownerOrg: orgA, askerOrg: orgB };
}

const rowsFor = async (site: Site, partner: string, ref: string) =>
  (await call(site, 'inspector.timeline', { partner, cursor: null })).items.filter((c) => c.ref === ref);

describe('a withheld answer is recorded as withheld on both sites', () => {
  it('the owner withholds a charged question: its row says withheld, the charge stands', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, SECRET_PROBE);
    expect((await loadAccount(owner.deps, askerOrg, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    expect(await call(owner, 'gate.recordAnswer', { probeId: id, withhold: true })).toEqual({ ok: true });

    const mine = await rowsFor(owner, askerOrg, id);
    expect(mine.map((c) => `${c.kind}:${c.costBits}:${String(c.withheld)}`)).toEqual([`probe:${COST_SAME_BITS}:undefined`, 'refusal:0:true']);
    expect(mine[1]?.rule).toBeUndefined();
    expect((await loadAccount(owner.deps, askerOrg, SCOPE)).spentBits).toBe(COST_SAME_BITS); // no refund

    const theirs = await rowsFor(asker, ownerOrg, id);
    expect(theirs.map((c) => `${c.kind}:${c.costBits}:${String(c.withheld)}`)).toEqual(['probe:0:undefined', 'refusal:0:true']);
  });

  it('a Public question withheld costs nothing and is still withheld, not refused', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, PUBLIC_PROBE);
    await call(owner, 'gate.recordAnswer', { probeId: id, withhold: true });
    expect((await rowsFor(owner, askerOrg, id)).find((c) => c.kind === 'refusal')?.withheld).toBe(true);
    expect((await rowsFor(asker, ownerOrg, id)).find((c) => c.kind === 'refusal')?.withheld).toBe(true);
  });

  it('a refusal by the gate is not marked withheld, on either site', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await twoSites();
    const id = await ask(asker, ownerOrg, HOSTILE_EMAIL);
    const mine = (await rowsFor(owner, askerOrg, id)).find((c) => c.kind === 'refusal');
    expect(mine?.rule).toBe('sealed-dependency');
    expect(mine?.withheld).toBeUndefined();
    expect((await rowsFor(asker, ownerOrg, id)).find((c) => c.kind === 'refusal')?.withheld).toBeUndefined();
  });
});
