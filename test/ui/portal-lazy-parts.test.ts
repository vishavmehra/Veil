// The portal panel's transcript card is not in its first download (perf-budget-2). Drawn before its chunk arrives it is only
// the fallback; once the chunk has loaded it draws what it drew as a static import. Drawn as a first paint is drawn.
import { createElement, Suspense } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '../../static/shared/copy';
import { TranscriptPanel } from '../../static/portal/lazy-parts';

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

// A cold run transforms the whole of @veil/core the first time the chunk is imported; do that here, under its own generous
// timeout. A lazy part still starts out unloaded: React asks for its chunk only when it is first drawn.
beforeAll(async () => {
  await import('../../static/shared/TranscriptPanel');
}, 90_000);

describe('the portal panel, transcript card', () => {
  it('draws after its chunk has loaded, with its load button waiting for a partner', async () => {
    const node = createElement(TranscriptPanel, { partner: undefined, scope: 'ticket:ABC-1' });
    expect(inBoundary(node)).toBe(WAIT);
    await vi.waitFor(() => { expect(inBoundary(node)).toContain(t('tx.portal.transcript.title')); }, { timeout: 15_000 });
    expect(inBoundary(node)).toMatch(/<button[^>]*disabled[^>]*>Show<\/button>/);
  });
});
