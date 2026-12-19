// Live check 3 (2026-12-19), N5: before consent is given, the policy card says which button starts automatic answers.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../static/shared/copy';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
// The real engine starts a Worker, which Node does not have; the screen only reads these members of it.
vi.mock('../../static/shared/engine', () => ({
  EngineError: class EngineError extends Error {},
  createWorkerEvaluator: () => ({}),
  createEngine: () => ({ subscribe: () => () => undefined, version: () => 0, file: () => undefined, statusOf: () => undefined }),
}));

import { PortalApp } from '../../static/portal/PortalApp';

describe('the portal policy card before consent (live check 3, N5)', () => {
  it('names the button that starts automatic answers', () => {
    const html = renderToStaticMarkup(createElement(PortalApp, { ticketKey: 'SUPP-1' })).replaceAll('&quot;', '"');
    expect(html).toContain(t('tx.portal.policy.press'));
    expect(t('tx.portal.policy.press')).toContain(t('tx.portal.accept'));
  });
});
