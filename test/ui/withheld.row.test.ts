// Live check 2 (2026-12-18), bug 2: the Inspector called a withheld answer "Question refused". The backend now marks that
// row `withheld` (test/backend/withheld.crossing.test.ts); the table and the drawer name it as withheld, and a refusal keeps
// its own words. Drawn to markup, as `proof-rejected.row.test.ts` draws the table.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import { InspectorDrawer } from '../../static/veil/InspectorDrawer';
import { TimelineTable } from '../../static/veil/TimelineTable';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: Record<string, unknown> & { children?: ReactNode }) =>
      h('button', { 'aria-label': p['aria-label'], 'aria-expanded': p['aria-expanded'] }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const render = (node: ReactNode): string => renderToStaticMarkup(createElement('div', null, node)).replaceAll('&#x27;', "'");
const row = (n: number, extra: Partial<Crossing> = {}): Crossing => ({ n, at: '2026-12-18T09:00:00Z', kind: 'refusal', ref: `r${n}`, costBits: 0, ...extra });
const withheld = row(1, { withheld: true });
const refused = row(2, { rule: 'sealed-dependency' });

describe('the table', () => {
  const html = render(createElement(TimelineTable, { rows: [withheld, refused], selected: undefined, onSelect: () => undefined }));
  const local = (n: number): string => {
    const tr = html.split('<tr ').find((x) => x.includes(`<th scope="row" class="vl-num">${n}</th>`)) ?? '';
    return /<td class="vl-lane-local">([^<]*)<\/td>/.exec(tr)?.[1] ?? '';
  };

  it('names a withheld answer as withheld, not refused', () => {
    expect(local(1)).toBe(COPY['tx.insp.row.withheld']);
    expect(local(1)).not.toBe(COPY['tx.insp.row.refusal']);
  });

  it('keeps "Question refused" for a refusal', () => {
    expect(local(2)).toBe(COPY['tx.insp.row.refusal']);
  });

  it('says withheld in words that claim no more than D-30', () => {
    expect(t('tx.insp.row.withheld')).toBe('Answer withheld');
  });
});

describe('the drawer', () => {
  const drawer = (c: Crossing): string => render(createElement(InspectorDrawer, { crossing: c, entry: undefined, onClose: () => undefined }));

  it('opens a withheld row under the same name the table gives it', () => {
    expect(drawer(withheld)).toContain(t('tx.insp.row.withheld'));
    expect(drawer(withheld)).not.toContain(t('tx.insp.row.refusal'));
    expect(drawer(refused)).toContain(t('tx.insp.row.refusal'));
  });
});
