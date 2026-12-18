// The Agent Gate tab on the Veil page, first paint: what the owner sees before any issue or page is read. Each source offers
// only its own schema and says its data is read here; the page has a tab of its own beside the Inspector.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../static/shared/copy';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() }, requestJira: vi.fn(), requestConfluence: vi.fn() }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
vi.mock('../../static/shared/prover', () => ({ proveInBrowser: vi.fn() }));
// No Web Worker under the test runner: the same row host runs in-process.
vi.mock('../../static/shared/engine', async (original) => {
  const real = await original<typeof import('../../static/shared/engine')>();
  const kernel = await import('../../static/shared/engine.kernel');
  return { ...real, createWorkerEvaluator: () => real.evaluatorFromTransport(kernel.createRowHost()) };
});

import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';
import { AgentGateSession, AgentGateTab } from '../../static/veil/AgentGateTab';
import { VeilApp } from '../../static/veil/VeilApp';

const decode = (html: string): string => html.replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('AgentGateTab, first paint', () => {
  const html = decode(renderToStaticMarkup(createElement(AgentGateTab)));

  it('says what it is and where the issues are read', () => {
    expect(html).toContain(t('tx.ag.title'));
    expect(html).toContain(t('tx.ag.promise'));
    expect(html).toContain(t('tx.ag.read.waiting'));
  });

  it('offers the issue schema only, with the Sealed fields named as unusable', () => {
    const schemas = [...html.matchAll(/<option value="([^"]+\/\d+)"/g)].map((m) => m[1]);
    expect(schemas).toEqual(['jira-issues/1']);
    expect(html).toContain(t('tx.ag.labels'));
  });

  it('has the read button and the owner\'s consent switch', () => {
    expect(html).toContain(t('tx.ag.read'));
    expect(html).toContain(t('tx.ag.auto'));
  });
});

const sessionHtml = (source: 'jira' | 'confluence'): string => {
  const engine = createEngine({ invoke: vi.fn(), evaluator: evaluatorFromTransport(createRowHost()), autoTick: false });
  return decode(renderToStaticMarkup(createElement(AgentGateSession, { source, engine })));
};

describe('AgentGateTab: the source picker', () => {
  const html = decode(renderToStaticMarkup(createElement(AgentGateTab)));

  it('offers Jira issues and Confluence pages, and starts on Jira', () => {
    expect(html).toContain(t('tx.ag.source.label'));
    expect(html).toMatch(/<option value="jira" selected="">/);
    expect(html).toContain(`>${t('tx.ag.source.jira')}</option>`);
    expect(html).toContain(`>${t('tx.ag.source.confluence')}</option>`);
  });

  it('shows the Jira session first: no Confluence wording and no space field', () => {
    expect(html).toContain(t('tx.ag.title'));
    expect(html).not.toContain(t('tx.ag.cf.title'));
    expect(html).not.toContain(t('tx.ag.cf.space.label'));
  });
});

describe('AgentGateSession for Confluence, first paint', () => {
  const html = sessionHtml('confluence');

  it('says what it is and where the pages are read, in its own words', () => {
    expect(html).toContain(t('tx.ag.cf.title'));
    expect(html).toContain(t('tx.ag.cf.promise'));
    expect(html).toContain(t('tx.ag.cf.read.waiting'));
    expect(html).toContain(t('tx.ag.cf.read'));
    expect(html).not.toContain(t('tx.ag.title'));
    expect(html).not.toContain(t('tx.ag.read.waiting'));
  });

  it('offers the page schema only, with the Sealed fields named as unusable', () => {
    const schemas = [...html.matchAll(/<option value="([^"]+\/\d+)"/g)].map((m) => m[1]);
    expect(schemas).toEqual(['confluence-pages/1']);
    expect(html).toContain(t('tx.ag.cf.labels'));
  });

  it('has the optional space field with its note, and the owner\'s consent switch', () => {
    expect(html).toContain(t('tx.ag.cf.space.label'));
    expect(html).toContain(t('tx.ag.cf.space.note'));
    expect(html).not.toContain(t('tx.ag.cf.space.bad'));
    expect(html).toContain(t('tx.ag.auto'));
  });
});

describe('AgentGateSession for Jira, first paint', () => {
  it('is the Jira page as before: issue schema only, no space field', () => {
    const html = sessionHtml('jira');
    expect([...html.matchAll(/<option value="([^"]+\/\d+)"/g)].map((m) => m[1])).toEqual(['jira-issues/1']);
    expect(html).toContain(t('tx.ag.read.waiting'));
    expect(html).not.toContain(t('tx.ag.cf.space.label'));
  });
});

describe('VeilApp', () => {
  it('has an Agent Gate tab beside the Inspector', () => {
    const html = renderToStaticMarkup(createElement(VeilApp));
    expect(html).toContain(t('tx.nav.agentgate'));
    expect(html).toContain(t('tx.nav.inspector'));
  });
});
