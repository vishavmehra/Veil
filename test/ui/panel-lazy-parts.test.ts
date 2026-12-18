// The issue panel's parts that are not in its first download (perf-budget-2) are still the same screen once their chunk has
// loaded. For each lazy part: drawn before its chunk arrives it is only the fallback (so none of it is in the first paint),
// and after the chunk has loaded it draws what it drew when it was a static import. Drawn as a first paint is drawn,
// as the what-if card's test does.
import { createElement, Suspense } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseProbe } from '@veil/core';
import { DemoTools, DiagnosisBlock, EnglishBox, LessBox, prefetchReadBack, ReadBackLine, TwinBox } from '../../static/panel/lazy-parts';
import { COPY, t } from '../../static/shared/copy';
import { readBack } from '../../static/shared/readback';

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
  await Promise.all([import('../../static/panel/ComposeAids'), import('../../static/panel/TwinBox'), import('../../static/panel/DemoTools'), import('../../static/panel/DiagnosisBlock'), import('../../static/panel/ReadBackLine')]);
}, 90_000);

const SECRET_COUNT = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
const noop = (): void => undefined;

describe('the issue panel, compose card', () => {
  it('draws the English box only after its chunk has loaded, with its field and button', async () => {
    const node = createElement(EnglishBox, { schemaId: 'har/1', onDraft: noop });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, t('tx.claim.english'));
    expect(html).toContain(COPY['tx.claim.english.placeholder']);
    expect(html).toContain(t('tx.claim.draft'));
    expect(html).toContain('disabled'); // nothing typed yet: the button waits
  });

  it('offers a cheaper form of a Secret-filtered count once the "asks for less" chunk has loaded, and nothing for a free one', async () => {
    const costly = createElement(LessBox, { text: SECRET_COUNT, schemaId: 'har/1', onUse: noop });
    expect(inBoundary(costly)).toBe(WAIT);
    const html = await afterLoad(costly, t('tx.less.title'));
    expect(html).toContain('exists()');
    expect(html).toContain(t('tx.less.use'));
    const free = createElement(LessBox, { text: 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]', schemaId: 'har/1', onUse: noop });
    expect(inBoundary(free)).toBe('');
  });

  it('draws the synthetic-file box after its chunk has loaded, with its run button waiting for a question', async () => {
    const node = createElement(TwinBox, { text: '', schemaId: 'har/1' });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, t('tx.twin.title'));
    expect(html).toContain(COPY['tx.twin.note']);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Try on a synthetic file<\/button>/);
  });

  it('draws the demo questions after their chunk has loaded, and says when one was rejected before it left', async () => {
    const node = (rejectedHere: boolean): ReactNode =>
      createElement(DemoTools, { disabled: false, rejectedHere, onHostile: noop, onAsk: noop });
    expect(inBoundary(node(false))).toBe(WAIT);
    const html = await afterLoad(node(false), t('tx.demo.hostile.note'));
    for (const id of ['tx.demo.hostile.token', 'tx.demo.hostile.email', 'tx.demo.secret'] as const) expect(html).toContain(COPY[id]);
    expect(html).not.toContain('disabled');
    expect(html).not.toContain(COPY['tx.demo.hostile.notsent']);
    expect(inBoundary(node(true))).toContain(COPY['tx.demo.hostile.notsent']);
    expect(inBoundary(createElement(DemoTools, { disabled: true, rejectedHere: false, onHostile: noop, onAsk: noop }))).toContain('disabled');
  });
});

describe('the issue panel, read-back line and the conclusion of the agent', () => {
  it('draws the sentence that reads a draft back only after its chunk has loaded', async () => {
    const ast = parseProbe('from requests where status == 401 return count() in buckets [0, 1, 5, 20]');
    const node = createElement(ReadBackLine, { ast });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, t('tx.claim.read'));
    const sentence = renderToStaticMarkup(createElement('i', null, readBack(ast))).slice('<i>'.length, -'</i>'.length);
    expect(html).toBe(`<p class="vl-muted">${t('tx.claim.read')}: ${sentence}</p>`);
  });

  it('can be asked to fetch the read-back chunk ahead of the first draft, and says nothing about it', () => {
    expect(prefetchReadBack()).toBeUndefined();
  });

  it('draws a conclusion it cannot read as the sentence for that, after its chunk has loaded', async () => {
    const node = createElement(DiagnosisBlock, { raw: 'not a conclusion', answers: [] });
    expect(inBoundary(node)).toBe(WAIT);
    const html = await afterLoad(node, t('tx.panel.diagnosis.unreadable'));
    expect(html).toContain('role="status"');
  });
});
