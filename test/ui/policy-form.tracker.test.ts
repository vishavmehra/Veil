// P2 Agent Gate: the policy form's schema list. The file portal offers the file formats only; the Agent Gate offers the
// issue schema; a policy already saved on a tracker schema is never drawn as another one.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PolicyForm } from '../../static/shared/PolicyForm';
import type { PolicyValue } from '../../static/shared/PolicyForm';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const paint = (extra: { initial?: PolicyValue; schemaIds?: readonly string[] } = {}): string =>
  renderToStaticMarkup(createElement(PolicyForm, { saveLabel: 'Save policy', onSave: () => Promise.resolve(), ...extra }));

const options = (html: string): string[] => [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1] ?? '');

describe('PolicyForm schema list', () => {
  it('offers only the file formats by default: the log formats and the support-desk exports, never a tracker schema', () => {
    const ids = options(paint()).filter((id) => id.includes('/'));
    expect(ids).toEqual(['har/1', 'lines/1', 'zendesk-tickets/1', 'freshdesk-tickets/1', 'servicenow-incidents/1']);
  });

  it('offers the schemas it is given', () => {
    const ids = options(paint({ initial: { schemaId: 'jira-issues/1', budgetBits: 8, overrides: {} }, schemaIds: ['jira-issues/1'] })).filter((id) => id.includes('/'));
    expect(ids).toEqual(['jira-issues/1']);
  });

  it('keeps the schema of a saved policy in the list, so it is not shown as another one', () => {
    const ids = options(paint({ initial: { schemaId: 'jira-issues/1', budgetBits: 8, overrides: {} } })).filter((id) => id.includes('/'));
    expect(ids).toContain('jira-issues/1');
  });
});
