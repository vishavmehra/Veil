import { describe, expect, it } from 'vitest';
import { PAIRING_CODE_CHARS, PAIRING_CODE_TTL_MS } from '@veil/core';
import { getPartner } from '../../src/state/partners';
import { call, connect, makeSite, orgOf, pair } from './harness';

describe('pairing (flow §1, D-36)', () => {
  it("two sites pair, confirm and pin each other's first head", async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const atA = await getPartner(a.deps, orgB);
    const atB = await getPartner(b.deps, orgA);
    expect(atA?.state).toBe('active');
    expect(atB?.state).toBe('active');
    expect(atA?.pinnedHead?.org).toBe(orgB);
    expect(atB?.pinnedHead?.org).toBe(orgA);
  });

  it("the invite is a one-time code of the configured length, with this site's address and fingerprint", async () => {
    const a = makeSite('a');
    const invite = await call(a, 'partner.invite', {});
    expect(invite.code).toHaveLength(PAIRING_CODE_CHARS);
    expect(invite.inboundUrl).toBe(a.url);
    expect(invite.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it('refuses a wrong code: no partner is created on the inviting site', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const invite = await call(a, 'partner.invite', {});
    const wrong = invite.code === 'AAAAAAAAAAAA' ? 'BBBBBBBBBBBB' : 'AAAAAAAAAAAA';
    await call(b, 'partner.join', { code: wrong, inboundUrl: invite.inboundUrl });
    expect(await getPartner(a.deps, await orgOf(b))).toBeUndefined();
  });

  it('a code is single use: a second site cannot pair with the same invite', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const c = makeSite('c');
    connect(a, b, c);
    const invite = await call(a, 'partner.invite', {});
    await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    await call(c, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    expect(await getPartner(a.deps, await orgOf(b))).toBeDefined();
    expect(await getPartner(a.deps, await orgOf(c))).toBeUndefined();
  });

  it('an expired code is refused', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const invite = await call(a, 'partner.invite', {});
    a.clock.now += PAIRING_CODE_TTL_MS + 1000;
    await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    expect(await getPartner(a.deps, await orgOf(b))).toBeUndefined();
  });

  it('only an administrator can invite, join, confirm or move a budget', async () => {
    const a = makeSite('a');
    a.platform.jira.admin = false;
    await expect(call(a, 'partner.invite', {})).rejects.toThrow(/administrator/);
    const url = 'https://b.webtrigger.atlassian.app/public/token-b';
    await expect(call(a, 'partner.join', { code: 'ABCDEFGHJKMN', inboundUrl: url })).rejects.toThrow(
      /administrator/,
    );
    await expect(call(a, 'partner.confirm', { partner: 'a'.repeat(32) })).rejects.toThrow(/administrator/);
    await expect(
      call(a, 'ledger.setBudget', { partner: 'a'.repeat(32), scope: 'relationship', budgetBits: 1 }),
    ).rejects.toThrow(/administrator/);
  });

  it('refuses an address that is not a Forge web trigger', async () => {
    const b = makeSite('b');
    await expect(
      call(b, 'partner.join', { code: 'ABCDEFGHJKMN', inboundUrl: 'https://evil.example.com/x' }),
    ).rejects.toThrow(/address/);
  });
});
