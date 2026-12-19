// The pickers listed partners as short ids ("facadb16…") on two live sites (2026-12-18). Pairing stores no site name, so the
// only name a browser can honestly show is the domain a partner was confirmed by; everything else stays a short id.
import { describe, expect, it } from 'vitest';
import type { PartnerList } from '@veil/core';
import { partnerName } from '../../static/shared/format';
import { partnersFrom } from '../../static/shared/site-reads';
import { askablePartners } from '../../static/shared/store';

const ID = 'facadb16c3a24b6e8d1f0a9b7c5e3d21';
const OTHER = '16d6096c2e7f4a1b9c8d3e5f0a7b6c42';
const summary = (id: string, name: string): PartnerList['partners'][number] => ({
  id,
  name,
  fingerprint: `fp-${id.slice(0, 4)}`,
  state: 'active',
  budget: { budgetBits: 64, spentBits: 0 },
});
const listOf = (partners: PartnerList['partners'], verifiedDomains?: PartnerList['verifiedDomains']): PartnerList => ({
  fingerprint: 'own-0000',
  partners,
  ...(verifiedDomains === undefined ? {} : { verifiedDomains }),
});
const shown = (rows: ReturnType<typeof partnersFrom>, id: string): string => partnerName(id, rows);

describe('partner picker names', () => {
  it('names a partner by the domain it was confirmed by', () => {
    const rows = partnersFrom(listOf([summary(ID, '')], [{ partner: ID, domain: 'veil-partner.example.com', checkedAt: '2026-12-18T10:00:00.000Z' }]), []);
    expect(shown(rows, ID)).toBe('veil-partner.example.com');
  });

  it('shows a short id for a partner with no name and no verified domain, and never an empty label', () => {
    const rows = partnersFrom(listOf([summary(ID, ''), summary(OTHER, '')], [{ partner: OTHER, domain: 'acme.example', checkedAt: '2026-12-18T10:00:00.000Z' }]), []);
    expect(shown(rows, ID)).toBe('facadb16…');
    expect(shown(rows, OTHER)).toBe('acme.example');
  });

  it('keeps a name the backend set ahead of the domain, and the domain ahead of a remembered name', () => {
    const domains = [{ partner: ID, domain: 'veil-partner.example.com', checkedAt: '2026-12-18T10:00:00.000Z' }];
    expect(shown(partnersFrom(listOf([summary(ID, 'Harbor Systems')], domains), []), ID)).toBe('Harbor Systems');
    expect(shown(partnersFrom(listOf([summary(ID, '')], domains), [{ id: ID, name: 'old', state: 'active' }]), ID)).toBe('veil-partner.example.com');
    expect(shown(partnersFrom(listOf([summary(ID, '')]), [{ id: ID, name: 'old', state: 'active' }]), ID)).toBe('old');
  });
});

describe('partners a question can be sent to', () => {
  it('leaves out a removed partner and keeps active, pending and remembered ones', () => {
    const rows = [
      { id: ID, name: '', state: 'suspended' as const },
      { id: OTHER, name: '', state: 'active' as const },
      { id: 'p3', name: '', state: 'pending' as const },
      { id: 'p4', name: '', state: 'unknown' as const },
    ];
    expect(askablePartners(rows).map((p) => p.id)).toEqual([OTHER, 'p3', 'p4']);
  });
});
