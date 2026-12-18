// The Inspector's first paint (task p0-asker-display). Seen live on veil-dev: with nothing remembered by the browser yet
// the header read "Everything sent to or received from . If it isn't listed here, it didn't cross." Drawn here exactly as
// a first paint is: no partner list loaded, no `localStorage`.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { InspectorTab } from '../../static/veil/InspectorTab';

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

describe('InspectorTab, first paint with no partner known', () => {
  const html = renderToStaticMarkup(createElement(InspectorTab));

  it('names "your partner" instead of leaving the name empty', () => {
    expect(html).toContain("Everything sent to or received from your partner. If it isn&#x27;t listed here, it didn&#x27;t cross.");
    expect(html).not.toMatch(/received from \./);
  });

  it('still says nothing has crossed, rather than failing', () => {
    expect(html).toContain('Nothing has crossed yet.');
  });
});
