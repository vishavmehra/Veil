// In the portal's 252 px side column the native "Choose File / No file chosen" control spilled out of the drop box and kept
// saying "No file chosen" after a file was loaded (live check 2026-12-18). The native input is hidden; a button opens it, and
// the loaded file is named by the screen's own line.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../static/shared/copy';

const fake = vi.hoisted(() => ({ file: undefined as undefined | { name: string; size: number; fileHash: string; summary: { records: number; secretValues: number; sealedValues: number } } }));

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
// The real engine starts a Worker, which Node does not have; the screen only reads these four members of it.
vi.mock('../../static/shared/engine', () => ({
  EngineError: class EngineError extends Error {},
  createWorkerEvaluator: () => ({}),
  createEngine: () => ({ subscribe: () => () => undefined, version: () => 0, file: () => fake.file, statusOf: () => undefined }),
}));

import { PortalApp } from '../../static/portal/PortalApp';

const render = (): string => renderToStaticMarkup(createElement(PortalApp, { ticketKey: 'SUPP-1' }));
const fileInput = (html: string): string => html.match(/<input[^>]*type="file"[^>]*>/)?.[0] ?? '';

beforeEach(() => {
  fake.file = undefined;
});

describe('the portal panel file picker', () => {
  it('hides the native file input and offers a button named from copy', () => {
    const html = render();
    expect(fileInput(html)).toMatch(/\shidden(=""|\s|>)/);
    expect(html).toContain(`<button>${t('tx.portal.choose')}</button>`);
    expect(html).not.toMatch(/<label[^>]*>[^<]*<span>[^<]*<\/span><input[^>]*type="file"/); // not the old label around the native control
  });

  it('names the loaded file in its own line, from copy, and drops the waiting line', () => {
    fake.file = { name: 'trace.sample.har', size: 61_440, fileHash: 'db3451dc3c25abcdef', summary: { records: 58, secretValues: 160, sealedValues: 76 } };
    const html = render();
    expect(html).toContain('trace.sample.har · 60.0 KB · SHA-256 db3451dc3c25');
    expect(html).not.toContain(t('tx.portal.file.waiting'));
    expect(fileInput(html)).toMatch(/\shidden(=""|\s|>)/);
  });

  it('says to open a file before one is loaded', () => {
    expect(render()).toContain(t('tx.portal.file.waiting'));
  });
});
