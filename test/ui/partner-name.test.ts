// A sentence that names a partner always has a name (task p0-asker-display, seen live: "Everything sent to or received
// from . If it isn't listed here, it didn't cross."). The name comes from the partner list the backend returns; the
// site's own loopback partner has none, so it is recognised by its fingerprint; and a sentence never gets an empty one.
import { describe, expect, it } from 'vitest';
import type { PartnerList } from '@veil/core';
import { t } from '../../static/shared/copy';
import { partnerName } from '../../static/shared/format';
import { listedName, partnersFrom } from '../../static/shared/site-reads';

const ID = '3f9a1c2e5b7d4a60b1c8e9d0f2a34b56';
const OTHER = '9c04d8e1a7b34f2c8d5e6a1b0c3f7e82';
const listOf = (partners: PartnerList['partners'], fingerprint = 'aaaa-bbbb'): PartnerList => ({ fingerprint, partners });
const summary = (id: string, name: string, fingerprint: string, state: 'active' | 'pending' = 'active'): PartnerList['partners'][number] => ({
  id,
  name,
  fingerprint,
  state,
  budget: { budgetBits: 64, spentBits: 0 },
});

describe('partnerName', () => {
  it('is the partner\'s name when the list has one', () => {
    expect(partnerName(ID, [{ id: ID, name: 'Harbor Systems' }])).toBe('Harbor Systems');
  });

  it('is a short id while the partner has no name', () => {
    expect(partnerName(ID, [{ id: ID, name: '' }])).toBe('3f9a1c2e…');
    expect(partnerName(ID, [{ id: ID, name: '   ' }])).toBe('3f9a1c2e…');
    expect(partnerName(ID)).toBe('3f9a1c2e…');
    expect(partnerName(ID, [{ id: OTHER, name: 'Someone else' }])).toBe('3f9a1c2e…');
  });

  it('is "your partner" when there is no partner at all, never an empty string', () => {
    for (const none of [undefined, '']) {
      expect(partnerName(none, [])).toBe(t('tx.insp.partner.fallback'));
      expect(partnerName(none, [])).not.toBe('');
    }
  });

  it('makes the Inspector header read as a sentence in every case', () => {
    for (const id of [undefined, ID]) {
      const line = t('tx.insp.subtitle', { partner: partnerName(id) });
      expect(line).not.toMatch(/from \./);
      expect(line).not.toMatch(/\{partner\}/);
    }
    expect(t('tx.insp.subtitle', { partner: partnerName(undefined) })).toBe(
      "Everything sent to or received from your partner. If it isn't listed here, it didn't cross.",
    );
  });
});

describe('partnersFrom (the partner list the backend returns, merged with what this browser remembers)', () => {
  it('lists every partner the backend knows, even when this browser remembers none (a fresh browser, or no localStorage)', () => {
    const rows = partnersFrom(listOf([summary(ID, 'Harbor Systems', 'f1')]), []);
    expect(rows).toEqual([{ id: ID, name: 'Harbor Systems', state: 'active' }]);
  });

  it('names the loopback partner "this site": its fingerprint is this site\'s own', () => {
    const rows = partnersFrom(listOf([summary(ID, '', 'aaaa-bbbb')], 'aaaa-bbbb'), []);
    expect(rows[0]?.name).toBe(t('tx.demo.loopback.name'));
    expect(rows[0]?.name).toContain('this site');
  });

  it('does not take another partner for the loopback one', () => {
    const rows = partnersFrom(listOf([summary(OTHER, '', 'ffff-0000')], 'aaaa-bbbb'), []);
    expect(rows[0]?.name).toBe('');
    expect(partnerName(OTHER, rows)).toBe('9c04d8e1…');
  });

  it('keeps a name this browser remembers when the backend has none, and prefers the backend\'s own name', () => {
    const known = [{ id: ID, name: 'Remembered', state: 'active' as const }];
    expect(partnersFrom(listOf([summary(ID, '', 'f1')]), known)[0]?.name).toBe('Remembered');
    expect(partnersFrom(listOf([summary(ID, 'Backend', 'f1')]), known)[0]?.name).toBe('Backend');
  });

  it('keeps a partner added by id that the backend does not list, after the listed ones', () => {
    const known = [{ id: OTHER, name: '', state: 'unknown' as const }];
    const rows = partnersFrom(listOf([summary(ID, 'Harbor Systems', 'f1')]), known);
    expect(rows.map((r) => r.id)).toEqual([ID, OTHER]);
    expect(rows[1]).toEqual({ id: OTHER, name: '', state: 'unknown' });
  });

  it('uses the backend\'s state, not the remembered one', () => {
    const known = [{ id: ID, name: '', state: 'pending' as const }];
    expect(partnersFrom(listOf([summary(ID, 'Harbor', 'f1', 'active')]), known)[0]?.state).toBe('active');
  });
});

// Seen live 2026-12-17: the Partners and Schedule tabs still showed the loopback partner as a short id. They now use the
// same rule as the picker.
describe('listedName (one rule for every tab)', () => {
  it('names the loopback partner "this site", keeps a set name, and leaves others empty for the caller\'s fallback', () => {
    expect(listedName({ name: '', fingerprint: 'aaaa-bbbb' }, 'aaaa-bbbb')).toBe(t('tx.demo.loopback.name'));
    expect(listedName({ name: 'Harbor', fingerprint: 'aaaa-bbbb' }, 'aaaa-bbbb')).toBe('Harbor');
    expect(listedName({ name: '', fingerprint: 'ffff-0000' }, 'aaaa-bbbb')).toBe('');
  });
});
