// The Inspector's parts that are not in the Veil page's first download (perf-budget-2) are still the same screen once their
// chunk has loaded. For each lazy part: drawn before its chunk arrives it is only the fallback (so none of it is in the
// first paint), and after the chunk has loaded it draws what it drew when it was a static import. Drawn as a first paint
// is drawn, as the what-if card's test does.
import { createElement, Suspense } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Crossing } from '@veil/core';
import { t } from '../../static/shared/copy';
import { InspectorDrawer, TranscriptPanel } from '../../static/veil/lazy-parts';

// The bridge refuses to load outside a Forge frame, and Atlaskit's compiled-CSS build does not load under the test runner;
// a plain element stands in for each component.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: { children?: ReactNode; isDisabled?: boolean; 'aria-label'?: string }) =>
      h('button', { disabled: p.isDisabled === true, 'aria-label': p['aria-label'] }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const WAIT = '<i data-fallback="true"></i>';
const inBoundary = (node: ReactNode): string => renderToStaticMarkup(createElement(Suspense, { fallback: createElement('i', { 'data-fallback': 'true' }) }, node));

/** Draw until the chunk behind `node` has arrived (a lazy part shows its fallback until then); returns what it drew. */
async function afterLoad(node: ReactNode, marker: string): Promise<string> {
  await vi.waitFor(() => { expect(inBoundary(node)).toContain(marker); }, { timeout: 15_000 });
  return inBoundary(node);
}

// A cold run transforms the whole of @veil/core the first time a chunk is imported; do that here, under its own generous
// timeout, so the tests below time only the part that matters. It does not change what they see: a lazy part still
// starts out unloaded, because React asks for its chunk only when it is first drawn and the answer comes a tick later.
beforeAll(async () => {
  await Promise.all([import('../../static/veil/InspectorDrawer'), import('../../static/shared/TranscriptPanel')]);
}, 90_000);

const noop = (): void => undefined;

describe('the Veil page, Inspector', () => {
  const crossing: Crossing = { n: 3, at: '2026-12-18T10:00:00.000Z', kind: 'head', ref: '4', costBits: 0 };

  it('draws a crossing\'s drawer as a named dialog after its chunk has loaded', async () => {
    const node = createElement(InspectorDrawer, { crossing, entry: undefined, onClose: noop });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, 'role="dialog"');
    expect(html).toContain(`aria-label="${t('tx.insp.drawer.title', { n: 3 })}"`);
    expect(html).toContain(t('tx.insp.drawer.close'));
  });

  it('draws the transcript panel after its chunk has loaded, with its load button waiting for a partner', async () => {
    const node = createElement(TranscriptPanel, { partner: undefined, scope: 'ticket:ABC-1', title: t('tx.insp.export') });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, t('tx.insp.export'));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Show<\/button>/);
  });
});
