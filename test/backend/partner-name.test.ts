// `partner.setName` (owner approval 2026-12-19 14:00 IST, D-243): an administrator gives a paired site a display name, so
// screens say "Northwind" instead of "b1b729d5…". It is a label on this site only (I-7). It is not a crossing: nothing is
// sent to the partner, no ledger entry is written, and nothing signed carries it (I-3 covers what crosses, and this does not).
import { PARTNER_NAME_MAX_CHARS } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { LOOPBACK_URL } from '../../src/transport/loopback';
import { ask, call, connect, makeSite, orgOf, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

async function paired(): Promise<{ owner: Site; asker: Site; ownerOrg: string; askerOrg: string }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA: ownerOrg, orgB: askerOrg } = await pair(owner, asker);
  return { owner, asker, ownerOrg, askerOrg };
}

const listed = async (site: Site, id: string) => (await call(site, 'partner.list', {})).partners.find((p) => p.id === id);

describe('partner.setName', () => {
  it('stores the name, returns the partner as the list shows it, and partner.list returns it', async () => {
    const { owner, askerOrg } = await paired();
    const before = await listed(owner, askerOrg);
    expect(before?.name).toBe('');
    const res = await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    expect(res).toEqual({ ...before, name: 'Northwind' }); // same five facts: id, name, fingerprint, state, budget
    expect(await listed(owner, askerOrg)).toEqual(res);
  });

  it('trims the name and folds runs of spaces', async () => {
    const { owner, askerOrg } = await paired();
    const res = await call(owner, 'partner.setName', { partner: askerOrg, name: '  Harbor   Bank \n' });
    expect(res.name).toBe('Harbor Bank');
    expect((await listed(owner, askerOrg))?.name).toBe('Harbor Bank');
  });

  it('an empty or blank name clears it', async () => {
    const { owner, askerOrg } = await paired();
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    expect((await call(owner, 'partner.setName', { partner: askerOrg, name: '' })).name).toBe('');
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    expect((await call(owner, 'partner.setName', { partner: askerOrg, name: '   ' })).name).toBe('');
    expect((await listed(owner, askerOrg))?.name).toBe('');
  });

  it('can be changed again; the last name wins', async () => {
    const { owner, askerOrg } = await paired();
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind Traders' });
    expect((await listed(owner, askerOrg))?.name).toBe('Northwind Traders');
  });

  it('only an administrator of this site can set a name, and nothing changes when one who is not tries', async () => {
    const { owner, askerOrg } = await paired();
    owner.platform.jira.admin = false;
    await expect(call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' })).rejects.toThrow('administrator');
    owner.platform.jira.admin = true;
    expect((await listed(owner, askerOrg))?.name).toBe('');
  });

  it(`refuses a name over ${PARTNER_NAME_MAX_CHARS} characters, and keeps the name it had`, async () => {
    const { owner, askerOrg } = await paired();
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    await expect(call(owner, 'partner.setName', { partner: askerOrg, name: 'x'.repeat(PARTNER_NAME_MAX_CHARS + 1) })).rejects.toThrow(
      `at most ${PARTNER_NAME_MAX_CHARS} characters`,
    );
    expect((await listed(owner, askerOrg))?.name).toBe('Northwind');
    const longest = 'y'.repeat(PARTNER_NAME_MAX_CHARS);
    expect((await call(owner, 'partner.setName', { partner: askerOrg, name: longest })).name).toBe(longest);
  });

  it.each(['North\u0000wind', 'North\twind', 'North\nwind', 'Northwind\u202Egnp', 'North\u200Bwind', 'North\u00A0wind'])(
    'refuses control, invisible and look-alike space characters (%j), and keeps the name it had',
    async (bad) => {
      const { owner, askerOrg } = await paired();
      await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
      await expect(call(owner, 'partner.setName', { partner: askerOrg, name: bad })).rejects.toThrow('letters, numbers');
      expect((await listed(owner, askerOrg))?.name).toBe('Northwind');
    },
  );

  it('refuses a name that is not text', async () => {
    const { owner, askerOrg } = await paired();
    for (const name of [undefined, null, 7, {}, ['a']]) {
      await expect(call(owner, 'partner.setName', { partner: askerOrg, name } as never)).rejects.toThrow('letters, numbers');
    }
  });

  it('refuses a bad id and an unknown partner', async () => {
    const { owner } = await paired();
    await expect(call(owner, 'partner.setName', { partner: 'nope', name: 'Northwind' })).rejects.toThrow('pairing: bad partner');
    await expect(call(owner, 'partner.setName', { partner: 'a'.repeat(32), name: 'Northwind' })).rejects.toThrow('pairing: unknown partner');
  });

  it('names a partner in any state: pending, active, removed', async () => {
    const owner = makeSite('owner');
    const asker = makeSite('asker');
    const { orgB } = await pair(owner, asker);
    await call(owner, 'partner.remove', { partner: orgB });
    expect((await call(owner, 'partner.setName', { partner: orgB, name: 'Old Northwind' })).state).toBe('suspended');
    const solo = makeSite('solo');
    await call(solo, 'partner.join', { code: '', inboundUrl: LOOPBACK_URL });
    const me = (await call(solo, 'partner.list', {})).partners[0];
    expect(me?.state).toBe('pending');
    expect((await call(solo, 'partner.setName', { partner: me?.id ?? '', name: 'Demo' })).name).toBe('Demo');
  });

  it('keeps the name when the partner row changes later: a probe arrives', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await paired();
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    await ask(asker, ownerOrg, PUBLIC_PROBE); // the owner's inbound handler rewrites the partner row (the sequence number)
    expect((await listed(owner, askerOrg))?.name).toBe('Northwind');
  });

  it('keeps the name of a partner that is still pending when it joins again', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const first = await call(a, 'partner.invite', {});
    await call(b, 'partner.join', { code: first.code, inboundUrl: first.inboundUrl });
    const aOrg = await orgOf(a);
    const bOrg = await orgOf(b);
    await call(a, 'partner.setName', { partner: bOrg, name: 'Bee Co' });
    await call(b, 'partner.setName', { partner: aOrg, name: 'Ay Co' });
    const second = await call(a, 'partner.invite', {});
    await call(b, 'partner.join', { code: second.code, inboundUrl: second.inboundUrl });
    expect((await listed(a, bOrg))?.name).toBe('Bee Co');
    expect((await listed(b, aOrg))?.name).toBe('Ay Co');
  });
});

describe('partner.setName is a label, not a crossing (I-3, I-7)', () => {
  it('sends nothing to the partner and the partner does not learn the name', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await paired();
    const sentBefore = owner.platform.http.sent.length;
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    expect(owner.platform.http.sent.length).toBe(sentBefore);
    expect((await listed(asker, ownerOrg))?.name).toBe('');
  });

  it('writes no Inspector row and no ledger entry, and leaves the budget as it was', async () => {
    const { owner, askerOrg } = await paired();
    const timeline = async () => (await call(owner, 'inspector.timeline', { partner: askerOrg, cursor: null })).items;
    const before = { rows: await timeline(), ledger: await call(owner, 'ledger.get', { partner: askerOrg, scope: SCOPE }) };
    await call(owner, 'partner.setName', { partner: askerOrg, name: 'Northwind' });
    expect(await timeline()).toEqual(before.rows);
    expect(await call(owner, 'ledger.get', { partner: askerOrg, scope: SCOPE })).toEqual(before.ledger);
  });

  it('is in no signed export: the transcript names the partner by id and never by display name', async () => {
    const { owner, asker, ownerOrg, askerOrg } = await paired();
    await ask(asker, ownerOrg, PUBLIC_PROBE);
    const name = 'Northwind Display Label';
    await call(owner, 'partner.setName', { partner: askerOrg, name });
    const doc = await call(owner, 'inspector.exportSigned', { partner: askerOrg, scope: SCOPE });
    expect(doc.entries.length).toBeGreaterThan(0);
    expect(JSON.stringify(doc)).not.toContain('Northwind');
    expect(JSON.stringify(doc)).toContain(askerOrg); // the verifiable identity is what the file carries
    expect(JSON.stringify(await call(owner, 'inspector.export', { partner: askerOrg, scope: SCOPE }))).not.toContain('Northwind');
  });
});
