// The Partners page with the partner list already loaded (roadmap §2.2 #8): without the lookup the page is exactly the
// fingerprint check it was; with it, a domain field appears on a waiting partner and a checked domain is stated with its
// limit. Drawn to static markup, so effects do not run: the loaded list is supplied by a stand-in for `usePoll`.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PartnerList } from '@veil/core';
import { describe, expect, it, vi } from 'vitest';

const loaded: { list: PartnerList } = { list: { fingerprint: 'aaaaaaaaaaaaaaaa', partners: [] } };

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
vi.mock('../../static/shared/hooks', () => ({
  usePoll: () => ({ data: loaded.list, error: undefined, reload: vi.fn() }),
  useChangeCount: () => 0,
}));
vi.mock('../../static/veil/TrackRecord', () => ({ TrackRecord: () => null }));

const { PartnersTab } = await import('../../static/veil/PartnersTab');

const row = (id: string, state: 'pending' | 'active') => ({
  id,
  name: '',
  fingerprint: '1234567890abcdef',
  state,
  budget: { budgetBits: 16, spentBits: 0 },
});
const A = 'a'.repeat(32);
const B = 'b'.repeat(32);
const draw = (list: PartnerList): string => {
  loaded.list = list;
  return renderToStaticMarkup(createElement(PartnersTab));
};

describe('a site that cannot look domains up (the manifest has no egress for it)', () => {
  const html = draw({ fingerprint: 'aaaaaaaaaaaaaaaa', partners: [row(A, 'pending')] });

  it('shows the fingerprint check alone: no domain field anywhere', () => {
    expect(html).toContain('The fingerprints match');
    expect(html).not.toMatch(/domain/i);
  });
});

describe('a site that can look domains up', () => {
  const html = draw({
    fingerprint: 'aaaaaaaaaaaaaaaa',
    domainLookup: true,
    partners: [row(A, 'pending'), row(B, 'active')],
    verifiedDomains: [{ partner: B, domain: 'acme-supply.com', checkedAt: '2026-12-17T09:00:00.000Z' }],
  });

  it('offers a domain for a waiting partner, with the fingerprint check as the fallback', () => {
    expect(html).toContain('Partner&#x27;s domain');
    expect(html).toContain('Without a domain, compare the fingerprints and confirm as before.');
    expect(html).toContain('The fingerprints match');
  });

  it('lets this site publish its own file, and says it is optional', () => {
    expect(html).toContain('Let a partner check you by domain');
    expect(html).toContain('Optional.');
  });

  it('states a checked domain with what it shows and nothing more', () => {
    expect(html).toContain('Checked against acme-supply.com');
    expect(html).toContain('control of that web site, nothing more');
  });

  it('does not offer the domain check on a partner that is already confirmed', () => {
    const active = draw({ fingerprint: 'aaaaaaaaaaaaaaaa', domainLookup: true, partners: [row(B, 'active')] });
    expect(active).not.toContain('Partner&#x27;s domain');
    expect(active).not.toContain('Check the domain and confirm');
  });
});
