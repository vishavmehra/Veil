// Live check 3 (2026-12-19), N4. After the partner site was reinstalled it had a new identity. The customer's tickets were
// still bound to the old one, so every question from the new pairing was refused ("this ticket is shared with a different
// partner"), and the dead partner stayed "Connected" with no way to remove it. `partner.remove` is the data owner's
// administrator's way out: the partner is removed for good (state `suspended`: nothing in, nothing out, no re-confirming),
// the tickets bound to it are released so the next partner's question can claim them through the gate's own rule, and the
// Inspector keeps a row for it under that partner (I-3). The gate, the charges and the ledger are unchanged; an asking
// site cannot rebind a ticket of the data owner's.
import { describe, expect, it } from 'vitest';
import { siteIdentity } from '../../src/state/identity';
import { loadTicketPartner } from '../../src/state/records';
import { LOOPBACK_URL } from '../../src/transport/loopback';
import { ask, call, connect, makeSite, orgOf, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

async function reinstalled(): Promise<{ owner: Site; old: Site; fresh: Site; oldOrg: string; freshOrg: string; ownerOrg: string }> {
  const owner = makeSite('owner');
  const old = makeSite('old');
  const fresh = makeSite('fresh');
  const { orgA: ownerOrg, orgB: oldOrg } = await pair(owner, old);
  await ask(old, ownerOrg, PUBLIC_PROBE); // binds the ticket to the old identity
  const { orgB: freshOrg } = await pair(owner, fresh);
  connect(owner, old, fresh);
  return { owner, old, fresh, oldOrg, freshOrg, ownerOrg };
}

const decisions = async (owner: Site, sender: string) =>
  (await call(owner, 'probe.inbox', { scope: SCOPE, settled: true })).filter((i) => i.probe.sender === sender).map((i) => i.decision);

describe('partner.remove (live check 3, N4)', () => {
  it('before: the new identity is refused on a ticket bound to the old one', async () => {
    const { owner, fresh, freshOrg, ownerOrg, oldOrg } = await reinstalled();
    await ask(fresh, ownerOrg, PUBLIC_PROBE);
    expect(await decisions(owner, freshOrg)).toEqual([expect.objectContaining({ kind: 'refuse', rule: 'wrong-partner' })]);
    expect(await loadTicketPartner(owner.deps, SCOPE)).toBe(oldOrg);
  });

  it('removes the old partner for good, releases its tickets, and the next question binds to the new partner', async () => {
    const { owner, old, fresh, freshOrg, ownerOrg, oldOrg } = await reinstalled();
    const removed = await call(owner, 'partner.remove', { partner: oldOrg });
    expect(removed.state).toBe('suspended');
    const list = await call(owner, 'partner.list', {});
    expect(list.partners.find((p) => p.id === oldOrg)?.state).toBe('suspended'); // still listed: its Inspector rows stay
    expect(await loadTicketPartner(owner.deps, SCOPE)).toBeUndefined();

    await ask(fresh, ownerOrg, PUBLIC_PROBE);
    expect(await decisions(owner, freshOrg)).toEqual([{ kind: 'release', costBits: 0 }]);
    expect(await loadTicketPartner(owner.deps, SCOPE)).toBe(freshOrg);

    // The removed partner can neither confirm again nor send: its envelopes are refused before any handler runs.
    await expect(call(owner, 'partner.confirm', { partner: oldOrg })).rejects.toThrow('suspended');
    const before = (await call(owner, 'probe.inbox', { scope: SCOPE, settled: true })).length;
    await ask(old, ownerOrg, PUBLIC_PROBE).catch(() => undefined);
    expect((await call(owner, 'probe.inbox', { scope: SCOPE, settled: true })).length).toBe(before);
  });

  it('writes one Inspector row under the removed partner, local and free; removing again changes nothing', async () => {
    const { owner, oldOrg } = await reinstalled();
    await call(owner, 'partner.remove', { partner: oldOrg });
    await call(owner, 'partner.remove', { partner: oldOrg });
    const rows = (await call(owner, 'inspector.timeline', { partner: oldOrg, cursor: null })).items.filter((c) => c.kind === 'removed');
    expect(rows).toEqual([expect.objectContaining({ kind: 'removed', ref: '1', costBits: 0 })]); // one ticket released
  });

  it('leaves the ledger as it was: the old partner\'s spent bits stay', async () => {
    const { owner, oldOrg } = await reinstalled();
    const before = await call(owner, 'ledger.get', { partner: oldOrg, scope: SCOPE });
    await call(owner, 'partner.remove', { partner: oldOrg });
    expect(await call(owner, 'ledger.get', { partner: oldOrg, scope: SCOPE })).toEqual(before);
  });

  it('only an administrator of this site can remove a partner; bad and unknown ids are refused', async () => {
    const { owner, oldOrg } = await reinstalled();
    owner.platform.jira.admin = false;
    await expect(call(owner, 'partner.remove', { partner: oldOrg })).rejects.toThrow('administrator');
    expect(await loadTicketPartner(owner.deps, SCOPE)).toBe(oldOrg);
    owner.platform.jira.admin = true;
    await expect(call(owner, 'partner.remove', { partner: 'nope' })).rejects.toThrow('pairing: bad partner');
    await expect(call(owner, 'partner.remove', { partner: 'a'.repeat(32) })).rejects.toThrow('pairing: unknown partner');
  });

  it('an asking site removing the data owner changes nothing on the data owner\'s side', async () => {
    const { owner, old, oldOrg, ownerOrg } = await reinstalled();
    await call(old, 'partner.remove', { partner: ownerOrg });
    expect(await loadTicketPartner(owner.deps, SCOPE)).toBe(oldOrg);
    expect((await call(owner, 'partner.list', {})).partners.find((p) => p.id === oldOrg)?.state).toBe('active');
    expect(await orgOf(owner)).toBe(ownerOrg);
  });

  it('refuses to remove the guided demo\'s own partner (this site, over loopback)', async () => {
    const solo = makeSite('solo');
    const self = (await siteIdentity(solo.deps)).org;
    await call(solo, 'partner.join', { code: '', inboundUrl: LOOPBACK_URL });
    await expect(call(solo, 'partner.remove', { partner: self })).rejects.toThrow('cannot be removed');
    expect((await call(solo, 'partner.list', {})).partners[0]?.state).toBe('pending');
  });
});
