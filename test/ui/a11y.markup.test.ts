// What a screen reader is given (task a11y-qa): one outline of headings however deep a screen is nested, a table with a
// caption and row headers, buttons that name their row, and a meter that says "low" in words. Drawn to text, the way
// test/ui/inspector-header.test.ts draws the Inspector, and read as markup.
import { createElement } from 'react';
import type { FunctionComponent, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import { BudgetMeter, Card, Page, Titled } from '../../static/shared/ui';
import { VeilApp } from '../../static/veil/VeilApp';
import { TimelineTable } from '../../static/veil/TimelineTable';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
// Atlaskit's compiled-CSS build does not load under the test runner; a plain element stands in for each component. The
// button keeps the attributes a screen reader reads.
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: Record<string, unknown> & { children?: ReactNode }) =>
      h('button', { 'aria-label': p['aria-label'], 'aria-expanded': p['aria-expanded'], 'aria-describedby': p['aria-describedby'] }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const count = (html: string, pattern: RegExp): number => (html.match(pattern) ?? []).length;
const render = (node: ReactNode): string => renderToStaticMarkup(createElement('div', null, node));
/** `createElement` for a component that takes children: its props are typed with them required, which a call with children after the props does not satisfy. */
const el = <P extends { children: ReactNode }>(component: (props: P) => ReactNode, props: Omit<P, 'children'>, child: ReactNode): ReactNode =>
  createElement(component as FunctionComponent<Record<string, unknown>>, props as Record<string, unknown>, child);

describe('headings: one outline', () => {
  const standalone = render(el(Page, { title: 'Panel' }, el(Card, { title: 'Partner', id: 'p' }, createElement('p', null, 'x'))));

  it('a bundle by itself has one <main>, one <h1>, and its cards at <h2>', () => {
    expect(count(standalone, /<main\b/g)).toBe(1);
    expect(count(standalone, /<h1\b/g)).toBe(1);
    expect(standalone).toMatch(/<h2 [^>]*id="p-h"[^>]*>Partner<\/h2>/);
  });

  it('a bundle inside a card (the guided demo) is a plain block whose title takes the next level, never a second <h1>', () => {
    const policy = el(Card, { title: 'Policy', id: 'q' }, createElement('p', null, 'x'));
    const customer = el(Card, { title: 'Customer', id: 'c' }, el(Page, { title: 'Customer panel' }, policy));
    const inDemo = render(el(Page, { title: 'Veil' }, el(Titled, { title: 'Demo' }, customer)));
    expect(count(inDemo, /<main\b/g)).toBe(1);
    expect(count(inDemo, /<h1\b/g)).toBe(1);
    // Veil h1 > Demo h2 > Customer card h3 > Customer panel h4 > Policy card h5: no level is skipped.
    expect(inDemo).toMatch(/<h2 [^>]*>Demo<\/h2>/);
    expect(inDemo).toMatch(/<h3 [^>]*>Customer<\/h3>/);
    expect(inDemo).toMatch(/<h4 [^>]*>Customer panel<\/h4>/);
    expect(inDemo).toMatch(/<h5 [^>]*>Policy<\/h5>/);
  });

  it('stops at <h6> however deep it goes', () => {
    let node: ReactNode = createElement('p', null, 'x');
    for (let i = 0; i < 8; i += 1) node = el(Card, { title: `Level ${i}` }, node);
    // The loop wraps, so Level 7 is the outermost card (h1) and Level 0 the innermost (h6, not h8).
    const html = render(node);
    expect(html).toContain('>Level 7</h1>');
    expect(html).toContain('>Level 2</h6>');
    expect(html).toContain('>Level 0</h6>');
    expect(html).not.toMatch(/<h[7-9]/);
  });

  it('draws a heading by its look, not its level, so a deep one is not smaller', () => {
    expect(standalone).toContain('class="vl-h-page"');
    expect(standalone).toContain('class="vl-h-card"');
  });
});

describe('the Veil page', () => {
  const html = renderToStaticMarkup(createElement(VeilApp));

  it('has one <main> and one <h1>', () => {
    expect(count(html, /<main\b/g)).toBe(1);
    expect(count(html, /<h1\b/g)).toBe(1);
  });

  it('names its tab list and gives only the selected tab a place in the tab order', () => {
    expect(html).toContain(`role="tablist" aria-label="${COPY['tx.a11y.tabs']}"`);
    expect(count(html, /role="tab"[^>]*tabindex="0"/g)).toBe(1);
    const tabs = count(html, /role="tab"/g);
    expect(tabs).toBeGreaterThan(1);
    expect(count(html, /role="tab"[^>]*tabindex="-1"/g)).toBe(tabs - 1); // every other tab, however many there are
  });
});

describe('BudgetMeter', () => {
  const meter = (spent: number, budget: number): string => render(createElement(BudgetMeter, { title: 'This ticket', spent, budget }));

  it('is a meter with a name and its value in words', () => {
    const html = meter(3, 16);
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-label="This ticket"');
    expect(html).toContain('aria-valuetext="3 of 16 used"');
  });

  it('says nothing when it first appears: it is announced when the count changes, not when a screen loads', () => {
    expect(meter(3, 16)).toMatch(/<span class="vl-sr-only" role="status"><\/span>/);
  });

  it('says "running low" in words as well as colour, and "used up" when it is', () => {
    expect(meter(14, 16)).toContain(t('tx.panel.budget.low'));
    expect(meter(3, 16)).not.toContain(t('tx.panel.budget.low'));
    expect(meter(16, 16)).toContain(t('tx.panel.budget.out'));
    expect(meter(16, 16)).not.toContain(t('tx.panel.budget.low'));
  });
});

describe('TimelineTable', () => {
  const row = (n: number, kind: Crossing['kind'], costBits = 0): Crossing => ({ n, at: '2026-12-18T09:00:00Z', kind, ref: `r${n}`, costBits });
  const rows = [row(1, 'probe'), row(2, 'refusal'), row(3, 'answer', 2)];
  const html = render(createElement(TimelineTable, { rows, selected: 2, onSelect: () => undefined }));

  it('has a caption, and a scroll box a keyboard can reach and name', () => {
    expect(html).toContain(`<caption class="vl-sr-only">${COPY['tx.a11y.timeline']}</caption>`);
    expect(html).toMatch(/<div class="vl-scroll" role="region" aria-label="[^"]+" tabindex="0">/);
  });

  it('has column headers, and the number of each row as its row header', () => {
    expect(count(html, /<th scope="col"/g)).toBe(6);
    expect(count(html, /<th scope="row"/g)).toBe(3);
  });

  it('puts words under Local or Crossed, so position and text both say where a row went', () => {
    const cells = (n: number): { local: string; cross: string } => {
      const tr = html.split('<tr ').find((x) => x.includes(`<th scope="row" class="vl-num">${n}</th>`)) ?? '';
      return {
        local: /<td class="vl-lane-local">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
        cross: /<td class="vl-lane-cross">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
      };
    };
    expect(cells(1)).toEqual({ local: '', cross: COPY['tx.insp.row.probe'] });
    expect(cells(2)).toEqual({ local: COPY['tx.insp.row.refusal'], cross: '' });
    expect(cells(3)).toEqual({ local: '', cross: COPY['tx.insp.row.answer'] });
  });

  it('tells each Details button which crossing it opens, and whether it is open', () => {
    expect(html).toContain('aria-label="Details of crossing 1" aria-expanded="false"');
    expect(html).toContain('aria-label="Details of crossing 2" aria-expanded="true"');
    expect(count(html, /aria-label="Details of crossing \d"/g)).toBe(3);
  });

  it('marks the open row beyond its tint, in data the stylesheet draws a bar from', () => {
    expect(count(html, /data-selected="true"/g)).toBe(1);
  });
});
