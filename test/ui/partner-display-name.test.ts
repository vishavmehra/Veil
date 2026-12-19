// A display name for a paired site (`partner.setName`, owner approved 2026-12-19 14:00 IST). It is a label on this site
// only (I-7): every screen shows it where it showed a short id, and wherever identity matters the id stays beside it.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARTNER_NAME_MAX_CHARS } from '@veil/core';
import type { PartnerList, PartnerSummary } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { PAGE_COPY, t } from '../../static/shared/copy';
import { partnerName, partnerOptionText, partnerWithId } from '../../static/shared/format';
import { partnersFrom, rowName } from '../../static/shared/site-reads';
import { knownPartners } from '../../static/shared/store';
import { InspectorTab } from '../../static/veil/InspectorTab';
import { PartnerNameForm, savePartnerName } from '../../static/veil/PartnerNameForm';
import { PartnerPicker } from '../../static/veil/PartnerPicker';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode; isDisabled?: boolean; type?: string }) => h('button', { disabled: p.isDisabled === true, type: p.type }, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const ID = '3f9a1c2e5b7d4a60b1c8e9d0f2a34b56';
const OTHER = '9c04d8e1a7b34f2c8d5e6a1b0c3f7e82';
const summary = (id: string, name: string, fingerprint = `fp-${id.slice(0, 4)}`): PartnerSummary => ({
  id,
  name,
  fingerprint,
  state: 'active',
  budget: { budgetBits: 64, spentBits: 0 },
});
const listOf = (partners: PartnerSummary[], verifiedDomains?: PartnerList['verifiedDomains']): PartnerList => ({
  fingerprint: 'own-0000',
  partners,
  ...(verifiedDomains === undefined ? {} : { verifiedDomains }),
});
const DOMAINS = [{ partner: ID, domain: 'northwind.example', checkedAt: '2026-12-19T08:00:00.000Z' }];
const remembering = (partners: { id: string; name: string; state: string }[]): void => {
  vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify(partners), setItem: vi.fn() } });
};
afterEach(() => { vi.unstubAllGlobals(); });

describe('naming precedence on every screen: the stored name, then the verified domain, then a remembered name, then a short id', () => {
  const nameOf = (list: PartnerList, known: { id: string; name: string; state: 'active' }[]): string => partnerName(ID, partnersFrom(list, known));
  const remembered = [{ id: ID, name: 'Old Label', state: 'active' as const }];

  it('the stored name beats the domain and the remembered name', () => {
    expect(nameOf(listOf([summary(ID, 'Northwind')], DOMAINS), remembered)).toBe('Northwind');
  });

  it('with no stored name the verified domain beats the remembered name', () => {
    expect(nameOf(listOf([summary(ID, '')], DOMAINS), remembered)).toBe('northwind.example');
  });

  it('with neither, the remembered name is used, and with nothing at all the short id', () => {
    expect(nameOf(listOf([summary(ID, '')]), remembered)).toBe('Old Label');
    expect(nameOf(listOf([summary(ID, '')]), [])).toBe('3f9a1c2e…');
  });

  it('a name saved on the Partners tab is the one the other tabs show, whatever this browser remembered before', () => {
    const rows = partnersFrom(listOf([summary(ID, 'Northwind Traders')], DOMAINS), remembered);
    expect(rows).toEqual([{ id: ID, name: 'Northwind Traders', state: 'active' }]);
    expect(rowName({ id: ID, name: 'Northwind Traders', fingerprint: 'fp-3f9a' }, 'own-0000')).toBe('Northwind Traders');
  });

  it('a cleared name falls back to the domain, then to the short id, on the next list', () => {
    expect(nameOf(listOf([summary(ID, '')], DOMAINS), [{ id: ID, name: '', state: 'active' }])).toBe('northwind.example');
    expect(nameOf(listOf([summary(ID, '')]), [{ id: ID, name: '', state: 'active' }])).toBe('3f9a1c2e…');
  });
});

describe('partnerWithId: the id stays beside a name', () => {
  it('is "name (short id)" for a named partner', () => {
    expect(partnerWithId(ID, [{ id: ID, name: 'Northwind' }])).toBe('Northwind (3f9a1c2e…)');
  });

  it('is the short id alone, or "your partner", when there is no name', () => {
    expect(partnerWithId(ID, [{ id: ID, name: '' }])).toBe('3f9a1c2e…');
    expect(partnerWithId(undefined, [])).toBe(t('tx.insp.partner.fallback'));
    expect(partnerWithId('', [])).toBe(t('tx.insp.partner.fallback'));
  });
});

describe('partnerOptionText: two options never read the same', () => {
  const known = [{ id: ID, name: 'Northwind' }, { id: OTHER, name: 'northwind' }, { id: 'c'.repeat(32), name: 'Harbor Bank' }];

  it('a name shared with another partner (in any letter case) gets its short id', () => {
    expect(partnerOptionText(ID, known)).toBe('Northwind (3f9a1c2e…)');
    expect(partnerOptionText(OTHER, known)).toBe('northwind (9c04d8e1…)');
  });

  it('a name no other partner has stays as typed', () => {
    expect(partnerOptionText('c'.repeat(32), known)).toBe('Harbor Bank');
  });

  it('the picker lists them so', () => {
    remembering([
      { id: ID, name: 'Northwind', state: 'active' },
      { id: OTHER, name: 'Northwind', state: 'active' },
    ]);
    const html = renderToStaticMarkup(createElement(PartnerPicker, { value: undefined, onChange: vi.fn() }));
    expect(html).toContain(`>Northwind (3f9a1c2e…)</option>`);
    expect(html).toContain(`>Northwind (9c04d8e1…)</option>`);
  });
});

describe('the Inspector header keeps the id beside the name', () => {
  it('says the name and its short id in the sentence', () => {
    remembering([{ id: ID, name: 'Northwind', state: 'active' }]);
    const html = renderToStaticMarkup(createElement(InspectorTab));
    expect(html).toContain('Everything sent to or received from Northwind (3f9a1c2e…).');
  });

  it('says only the short id for a partner with no name', () => {
    remembering([{ id: ID, name: '', state: 'active' }]);
    expect(renderToStaticMarkup(createElement(InspectorTab))).toContain('Everything sent to or received from 3f9a1c2e….');
  });
});

describe('savePartnerName', () => {
  it('asks the backend with the partner and the text, and remembers the name it kept in this browser', async () => {
    const writes: Record<string, string> = {};
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => writes[k] ?? null, setItem: (k: string, v: string) => { writes[k] = v; } } });
    const calls: unknown[] = [];
    const invoke = (async (name: string, req: unknown) => {
      calls.push([name, req]);
      return summary(ID, 'Northwind');
    }) as unknown as Invoke;
    const row = await savePartnerName(invoke, ID, '  Northwind ');
    expect(calls).toEqual([['partner.setName', { partner: ID, name: '  Northwind ' }]]);
    expect(row.name).toBe('Northwind');
    expect(knownPartners()).toEqual([{ id: ID, name: 'Northwind', state: 'active' }]);
  });

  it('remembers a cleared name as empty, so no old label lingers in this browser', async () => {
    const writes: Record<string, string> = { 'veil:partners': JSON.stringify([{ id: ID, name: 'Northwind', state: 'active' }]) };
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => writes[k] ?? null, setItem: (k: string, v: string) => { writes[k] = v; } } });
    await savePartnerName((async () => summary(ID, '')) as unknown as Invoke, ID, '');
    expect(knownPartners()).toEqual([{ id: ID, name: '', state: 'active' }]);
  });

  it('remembers nothing and passes the refusal on when the backend refuses', async () => {
    const writes: Record<string, string> = {};
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => writes[k] ?? null, setItem: (k: string, v: string) => { writes[k] = v; } } });
    const refuse = (async () => { throw new Error('only a Jira administrator can do this'); }) as unknown as Invoke;
    await expect(savePartnerName(refuse, ID, 'Northwind')).rejects.toThrow('administrator');
    expect(writes).toEqual({});
  });
});

describe('PartnerNameForm', () => {
  const html = renderToStaticMarkup(createElement(PartnerNameForm, { partner: ID, name: 'Northwind' }));

  it('is a labelled input holding the stored name, limited to the name length the backend allows', () => {
    expect(html).toContain(`<span class="vl-field-label">${PAGE_COPY['tx.pair.name.label']}</span>`);
    expect(html).toContain('value="Northwind"');
    expect(html).toContain(`maxLength="${PARTNER_NAME_MAX_CHARS}"`);
  });

  it('has a Save button that stays disabled until the name is changed', () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*type="submit"[^>]*>Save name<\/button>|<button[^>]*type="submit"[^>]*disabled=""[^>]*>Save name<\/button>/);
  });

  it('says it is a label on this site only that Veil does not check, and points at the fingerprint (I-7)', () => {
    expect(PAGE_COPY['tx.pair.name.hint']).toBe('Shown on this site only. Veil does not check it; the fingerprint is what identifies a partner.');
    expect(html).toContain(PAGE_COPY['tx.pair.name.hint']);
    expect(html).toContain(`aria-describedby="vl-name-hint-${ID}"`);
    expect(html).toContain(`id="vl-name-hint-${ID}"`);
  });

  it('shows no error or status line before anything is saved', () => {
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('role="status"');
  });
});
