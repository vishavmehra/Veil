// The policy form's first paint with a saved policy (B-13). A saved label change cannot be "removed": the server keeps it
// until a lower label is saved. So the form offers "Reset to default" on it, never "Remove"; and an override that sits at
// the field's own label is not drawn at all. Drawn as a first paint is, with the policy `gate.getPolicy` returned.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PolicyForm } from '../../static/shared/PolicyForm';
import type { PolicyValue } from '../../static/shared/PolicyForm';

// The bridge refuses to load outside a Forge frame, and Atlaskit's compiled-CSS build does not load under the test runner;
// a plain element stands in for each component.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const paint = (initial?: PolicyValue): string =>
  renderToStaticMarkup(createElement(PolicyForm, { saveLabel: 'Save policy', onSave: () => Promise.resolve(), ...(initial === undefined ? {} : { initial }) }));

const saved: PolicyValue = { schemaId: 'har/1', budgetBits: 8, overrides: { 'header.cookie': 'sealed' } };

describe('PolicyForm, a saved label change', () => {
  const html = paint(saved);

  it('is drawn, with a button that resets it', () => {
    expect(html).toContain('header.cookie');
    expect(html).toContain('Sealed');
    expect(html).toContain('Reset to default');
  });

  it('is not offered a "Remove" that would change nothing on the server', () => {
    expect(html).not.toMatch(/>Remove</);
  });

  it('says that a saved change stays until it is reset', () => {
    expect(html).toContain('A saved change stays until you reset it.');
  });
});

describe('PolicyForm, an override at the field\'s own label', () => {
  it('is not drawn: it changes nothing', () => {
    const html = paint({ ...saved, overrides: { 'header.cookie': 'secret', req_body: 'sealed' } });
    expect(html).not.toContain('header.cookie</code>');
    expect(html).toContain('req_body</code>');
  });
});

describe('PolicyForm, no saved policy', () => {
  it('draws no rows and no buttons for them', () => {
    const html = paint();
    expect(html).not.toContain('Reset to default');
    expect(html).not.toMatch(/>Remove</);
  });
});
