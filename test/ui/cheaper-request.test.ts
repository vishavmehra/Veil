// The least-disclosure request on the screens (owner approval 2026-12-18), drawn as static markup with no screen: the data
// owner's button under a costly question, the asker's suggestion with "Use this question", what is said aloud, and the
// Inspector row and drawer on either site. The backend half is test/backend/cheaper-request.test.ts.
import { createElement, isValidElement, Suspense } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SCHEMAS, type Crossing } from '@veil/core';
import { noticeAnnouncement } from '../../static/shared/a11y';
import { requestedForm } from '../../static/shared/asker-view';
import { COPY, t } from '../../static/shared/copy';
import { RequestedForm } from '../../static/panel/ComposeAids';
import { RequestedForm as LazyRequestedForm } from '../../static/panel/lazy-parts';
import { CheaperForms } from '../../static/portal/lazy-parts';
import { InspectorDrawer, RequestedFormNote } from '../../static/veil/InspectorDrawer';
import { KIND_TEXT, TimelineTable } from '../../static/veil/TimelineTable';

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

const COSTLY = 'from requests where header("cookie") == "abc" return count() in buckets [0, 1, 5, 20]';
const CHEAPEST = 'from requests where header("cookie") == "abc" return exists() as bool';
const PROBE = '01KCPQ0000000000000000000A';

const render = (node: ReactNode): string => renderToStaticMarkup(createElement('div', null, node)).replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
const inBoundary = (node: ReactNode): string => render(createElement(Suspense, { fallback: null }, node));
async function afterLoad(node: ReactNode, marker: string): Promise<string> {
  await vi.waitFor(() => { expect(inBoundary(node)).toContain(marker); }, { timeout: 15_000 });
  return inBoundary(node);
}
beforeAll(async () => {
  await Promise.all([import('../../static/panel/ComposeAids'), import('../../static/portal/CheaperForms')]);
}, 90_000);

const row = (n: number, kind: Crossing['kind'], ref: string, extra: Partial<Crossing> = {}): Crossing => ({
  n,
  at: '2026-12-18T09:00:00Z',
  kind,
  ref,
  costBits: 0,
  ...extra,
});
const request = (n: number, ref = PROBE): Crossing => row(n, 'cheaper-request', ref, { requested: { text: CHEAPEST, costBits: 1 } });

describe('requestedForm: the asker finds the form asked for in place of one of its questions', () => {
  it('reads it from the cheaper-request row about that question, and from no other row', () => {
    const rows = [row(0, 'probe', PROBE), row(1, 'refusal', PROBE), request(2), request(3, 'OTHER')];
    expect(requestedForm(PROBE, rows)).toEqual({ text: CHEAPEST, costBits: 1 });
    expect(requestedForm('NONE', rows)).toBeUndefined();
    expect(requestedForm(PROBE, [row(0, 'probe', PROBE), row(1, 'cheaper-request', PROBE)])).toBeUndefined(); // no form: nothing to offer
    expect(requestedForm(PROBE, [])).toBeUndefined();
  });

  it('is said aloud once it arrives, and a refusal is still said as before', () => {
    expect(noticeAnnouncement({ id: PROBE, text: COSTLY }, request(2))).toBe(t('tx.ask.panel.title'));
    expect(noticeAnnouncement({ id: 'OTHER', text: COSTLY }, request(2))).toBeUndefined();
    expect(noticeAnnouncement({ id: PROBE, text: COSTLY }, row(3, 'refusal', PROBE))).toBe(t('tx.status.withheld'));
  });
});

describe('the asker\'s panel shows it as a suggestion', () => {
  it('says who asked, that the person sends it, and that the first question keeps its cost', () => {
    const html = render(createElement(RequestedForm, { form: { text: CHEAPEST, costBits: 1 }, onUse: () => undefined }));
    expect(html).toContain(t('tx.ask.panel.title'));
    expect(html).toContain(COPY['tx.ask.panel.note']);
    expect(html).toContain(CHEAPEST);
    expect(html).toContain(t('tx.less.use'));
    expect(COPY['tx.ask.panel.note']).toMatch(/you send it yourself/);
    expect(COPY['tx.ask.panel.note']).toMatch(/keeps its cost/);
  });

  it('"Use this question" only hands the text to the question box; it calls no resolver', async () => {
    const { invoke } = await import('@forge/bridge');
    const used: string[] = [];
    const tree = RequestedForm({ form: { text: CHEAPEST, costBits: 1 }, onUse: (x) => { used.push(x); } });
    const buttons: ReactElement<{ onClick?: () => void }>[] = [];
    const walk = (n: ReactNode): void => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (isValidElement<{ children?: ReactNode; onClick?: () => void }>(n)) {
        if (n.props.onClick !== undefined) buttons.push(n);
        walk(n.props.children);
      }
    };
    walk(tree);
    expect(buttons).toHaveLength(1);
    buttons[0]?.props.onClick?.();
    expect(used).toEqual([CHEAPEST]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('is a lazy part of the panel: not in its first download', async () => {
    const node = createElement(LazyRequestedForm, { form: { text: CHEAPEST, costBits: 1 }, onUse: () => undefined });
    expect(await afterLoad(node, t('tx.ask.panel.title'))).toContain(CHEAPEST);
  });
});

describe('the data owner\'s button under a costly question', () => {
  const schema = SCHEMAS['har/1'];

  it('with a question and ticket: the forms, what a request holds, and "Ask for a cheaper form"', async () => {
    if (schema === undefined) throw new Error('no schema');
    const node = createElement(CheaperForms, { text: COSTLY, schema, partner: 'Acme', ask: { probeId: PROBE, scope: 'ticket:ACME-12' } });
    const html = await afterLoad(node, t('tx.ask.portal.button'));
    expect(html).toContain(t('tx.ask.portal.note', { partner: 'Acme' }));
    expect(html).toContain(COPY['tx.ask.portal.what']);
    expect(html).toContain('exists()');
    expect(html).not.toContain(COPY['tx.portal.less.note'].slice(-30)); // the read-only note says nothing is sent: not shown here
    expect(html).toMatch(/<button[^>]*>Ask for a cheaper form<\/button>/);
  });

  it('without them it stays the read-only list it was', async () => {
    if (schema === undefined) throw new Error('no schema');
    const html = await afterLoad(createElement(CheaperForms, { text: COSTLY, schema, partner: 'Acme' }), t('tx.portal.less.title'));
    expect(html).toContain(t('tx.portal.less.note', { partner: 'Acme' }));
    expect(html).not.toMatch(/<button/);
  });

  it('claims no more than the request is: a question and a form, 0 bits, and no refund', () => {
    expect(COPY['tx.ask.portal.what']).toMatch(/not from the file/);
    expect(COPY['tx.ask.portal.what']).toMatch(/0 bits/);
    expect(COPY['tx.ask.portal.note']).toMatch(/does not refund/);
    for (const id of Object.keys(COPY).filter((k) => k.startsWith('tx.ask.') || k.startsWith('tx.insp.cheaper'))) {
      expect(COPY[id as keyof typeof COPY], id).not.toMatch(/nothing (?:else )?(?:is |was )?(?:revealed|shared|learned)|no information/i);
    }
  });
});

describe('the Inspector, on either site', () => {
  it('puts the row under Crossed, in words, with its 0-bit cost', () => {
    expect(KIND_TEXT['cheaper-request']).toBe('tx.insp.row.cheaper');
    const html = render(createElement(TimelineTable, { rows: [request(4)], selected: undefined, onSelect: () => undefined }));
    expect(html).toMatch(/data-crossed="true" data-kind="cheaper-request"/);
    expect(html).toContain(`<td class="vl-lane-cross">${t('tx.insp.row.cheaper')}</td>`);
  });

  it('the drawer shows the form asked for and its cost, as text', () => {
    const html = render(createElement(InspectorDrawer, { crossing: request(4), entry: undefined, onClose: () => undefined }));
    expect(html).toContain(t('tx.insp.cheaper.form'));
    expect(html).toContain(CHEAPEST);
    expect(html).toContain(COPY['tx.insp.cheaper.note']);
    expect(html).not.toContain(t('tx.insp.drawer.notfound')); // a request has no transcript entry of its own
    const hostile = render(createElement(RequestedFormNote, { requested: { text: '<img src=x onerror=alert(1)>', costBits: 0 } }));
    expect(hostile).not.toContain('<img');
  });
});
