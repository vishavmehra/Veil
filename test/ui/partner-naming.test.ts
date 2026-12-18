// A partner is named the same way on every screen (B-18, task ui-gaps): its listed name, else "this site" for the loopback
// partner, else a short id, else "your partner". Never an empty string. Seen live on the Inspector ("received from .");
// ScheduleTab and PolicyTab still built their own name from what the browser remembered once.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../static/shared/copy';
import { rowName } from '../../static/shared/site-reads';
import { PartnerPicker } from '../../static/veil/PartnerPicker';
import { PolicyTab } from '../../static/veil/PolicyTab';
import { ScheduleTab } from '../../static/veil/ScheduleTab';

// The bridge refuses to load outside a Forge frame; the first paint never calls it (effects do not run when drawing to text).
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
// Atlaskit's compiled-CSS build does not load under the test runner; a plain element stands in for each component.
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
// The proof assets are not needed to draw the page.
vi.mock('../../static/shared/prover', () => ({ proveInBrowser: vi.fn() }));

const ID = '3f9a1c2e5b7d4a60b1c8e9d0f2a34b56';

/** A browser that remembers these partners, the way `store.ts` reads them. */
const remembering = (partners: { id: string; name: string; state: string }[]): void => {
  vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify(partners), setItem: vi.fn() } });
};
afterEach(() => { vi.unstubAllGlobals(); });

describe('rowName: a row of the partner list', () => {
  const own = 'aaaa-bbbb';

  it('is the name the backend set', () => {
    expect(rowName({ id: ID, name: 'Harbor Systems', fingerprint: 'f1' }, own)).toBe('Harbor Systems');
  });

  it('is "this site" for the loopback partner, whose fingerprint is this site\'s own', () => {
    expect(rowName({ id: ID, name: '', fingerprint: own }, own)).toBe(t('tx.demo.loopback.name'));
  });

  it('is a short id when there is no name, even a name of spaces', () => {
    expect(rowName({ id: ID, name: '', fingerprint: 'f1' }, own)).toBe('3f9a1c2e…');
    expect(rowName({ id: ID, name: '   ', fingerprint: 'f1' }, own)).toBe('3f9a1c2e…');
  });
});

describe('ScheduleTab, first paint with no partner known', () => {
  const html = renderToStaticMarkup(createElement(ScheduleTab));

  it('asks "your partner" instead of leaving the name empty', () => {
    expect(html).toContain('Ask your partner for a verified date');
    expect(html).not.toMatch(/Ask\s+for a verified date/);
  });

  it('says whose recorded tasks the date rests on', () => {
    expect(html).toContain('A workable plan exists in your partner&#x27;s recorded tasks.');
  });
});

describe('ScheduleTab, first paint with a partner that has no name', () => {
  it('names it by a short id', () => {
    remembering([{ id: ID, name: '', state: 'active' }]);
    const html = renderToStaticMarkup(createElement(ScheduleTab));
    expect(html).toContain('Ask 3f9a1c2e… for a verified date');
  });
});

describe('PartnerPicker', () => {
  it('shows a partner whose name is only spaces by its short id, not as a blank option', () => {
    remembering([{ id: ID, name: '   ', state: 'active' }]);
    const html = renderToStaticMarkup(createElement(PartnerPicker, { value: undefined, onChange: vi.fn() }));
    expect(html).toMatch(new RegExp(`<option value="${ID}"[^>]*>3f9a1c2e…</option>`));
  });

  it('shows the name the browser remembers', () => {
    remembering([{ id: ID, name: 'Harbor Systems', state: 'active' }]);
    const html = renderToStaticMarkup(createElement(PartnerPicker, { value: undefined, onChange: vi.fn() }));
    expect(html).toMatch(new RegExp(`<option value="${ID}"[^>]*>Harbor Systems</option>`));
  });
});

describe('PolicyTab', () => {
  it('draws with no partner known, and with one', () => {
    expect(renderToStaticMarkup(createElement(PolicyTab))).toContain('Policy and budget');
    remembering([{ id: ID, name: 'Harbor Systems', state: 'active' }]);
    expect(renderToStaticMarkup(createElement(PolicyTab))).toContain('Harbor Systems');
  });
});
