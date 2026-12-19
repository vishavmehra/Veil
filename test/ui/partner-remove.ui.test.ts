// Live check 3 (2026-12-19), N4: what the screens say about a removed partner and about a question refused because the
// request answers another partner.
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { InboxItem } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import { KIND_TEXT, rowText } from '../../static/veil/TimelineTable';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
vi.mock('../../static/shared/engine', () => ({
  EngineError: class EngineError extends Error {},
  createWorkerEvaluator: () => ({}),
  createEngine: () => ({ subscribe: () => () => undefined, version: () => 0, file: () => undefined, statusOf: () => undefined }),
}));

const { boundLine } = await import('../../static/portal/PortalApp');

const OLD = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const item = (decision: InboxItem['decision']): InboxItem => ({
  probe: { id: 'p', text: '', schemaId: 'har/1', sender: 'b'.repeat(32), sig: '' },
  decision,
});

describe('a removed partner on screen (live check 3, N4)', () => {
  it('its Inspector row says the site removed it, and a removed partner reads "Removed", not "Paused"', () => {
    expect(KIND_TEXT.removed).toBe('tx.insp.row.removed');
    expect(t(rowText({ n: 1, at: '2026-12-19T09:00:00Z', kind: 'removed', ref: '1', costBits: 0 }))).toBe('Partner removed by this site');
    expect(COPY['tx.pair.state.suspended']).toBe('Removed');
  });

  it('a question refused because the request answers another partner names that partner and the way out', () => {
    const line = boundLine(item({ kind: 'refuse', rule: 'wrong-partner', detail: 'this ticket is bound to another partner' }), OLD);
    expect(line).toBe(t('tx.portal.bound', { partner: 'a1b2c3d4…' }));
    expect(line).toContain('remove that partner under Partners');
  });

  it('says nothing on other questions, or when the bound partner is not known', () => {
    expect(boundLine(item({ kind: 'refuse', rule: 'sealed-dependency', detail: '' }), OLD)).toBeUndefined();
    expect(boundLine(item({ kind: 'release', costBits: 0 }), OLD)).toBeUndefined();
    expect(boundLine(item({ kind: 'refuse', rule: 'wrong-partner', detail: '' }), undefined)).toBeUndefined();
  });
});
