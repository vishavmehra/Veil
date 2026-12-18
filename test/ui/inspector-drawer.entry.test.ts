// The Inspector's detail drawer, as seen live on veil-dev (2026-12-18, live-check bugs 4 and 5).
// Bug 4: the owner's gate writes two transcript entries for an answered question, the decision and then the answer, both
// under the question's id. The drawer took the first one and said "No answer left for this question." on the question's
// row and on the answer's row. Bug 5: a refused row's drawer said "Cost: 1 bit" (the question re-typed here, with the
// shipped schema) while the row said "No cost". The drawer now shows the gate's own decision and the row's own cost.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing, GateDecision, TranscriptEntry } from '@veil/core';
import { t } from '../../static/shared/copy';
import { DEMO_SECRET_QUESTION } from '../../static/shared/demo';
import { InspectorDrawer } from '../../static/veil/InspectorDrawer';
import { entryFor } from '../../static/veil/InspectorTab';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const render = (node: ReactNode): string => renderToStaticMarkup(createElement('div', null, node)).replaceAll('&#x27;', "'");
const ID = '01JFAKEPROBE0000000000000A';
const released: GateDecision = { kind: 'release', costBits: 1 };
const entry = (n: number, decision: GateDecision, answer?: boolean): TranscriptEntry => ({
  n,
  ticket: 'SUPP-1',
  fileHash: '0'.repeat(64),
  probeId: ID,
  probeText: DEMO_SECRET_QUESTION,
  decision,
  ...(answer === undefined ? {} : { answer }),
  prevHash: '0'.repeat(64),
  hash: String(n).padStart(64, '0'),
});
const row = (kind: Crossing['kind'], costBits: number, extra: Partial<Crossing> = {}): Crossing => ({
  n: 7,
  at: '2026-12-18T09:00:00Z',
  kind,
  ref: ID,
  costBits,
  ...extra,
});
const drawer = (c: Crossing, e: TranscriptEntry | undefined, cost?: number): string =>
  render(createElement(InspectorDrawer, { crossing: c, entry: e, onClose: () => undefined, ...(cost === undefined ? {} : { cost }) }));

describe('entryFor: the transcript entry a row opens', () => {
  const decisionEntry = entry(8, released);
  const answerEntry = entry(9, released, false);

  it('is the entry that carries the answer, when the question was answered', () => {
    expect(entryFor([decisionEntry, answerEntry], ID)).toBe(answerEntry);
    expect(entryFor([answerEntry, decisionEntry], ID)).toBe(answerEntry);
  });

  it('is the decision entry when no answer left, and nothing for another question', () => {
    expect(entryFor([decisionEntry], ID)).toBe(decisionEntry);
    expect(entryFor([decisionEntry, answerEntry], 'other')).toBeUndefined();
  });
});

describe('InspectorDrawer: the answer and the cost', () => {
  it('shows the answer that left on the question row and on the answer row (bug 4)', () => {
    const e = entryFor([entry(8, released), entry(9, released, false)], ID);
    for (const kind of ['probe', 'answer'] as const) {
      const html = drawer(row(kind, 1), e);
      expect(html, kind).not.toContain(t('tx.insp.drawer.noanswer'));
      expect(html, kind).toContain(t('tx.insp.drawer.answer'));
      expect(html, kind).toContain(t('tx.insp.drawer.reveals'));
    }
  });

  it('a question the gate refused shows the gate\'s rule, not a cost the row did not charge (bug 5)', () => {
    const refused: GateDecision = { kind: 'refuse', rule: 'wrong-partner', detail: 'this ticket is bound to another partner' };
    const html = drawer(row('refusal', 0, { rule: 'wrong-partner' }), entry(3, refused));
    expect(html).toContain(t('rf.wrong-partner'));
    expect(html).not.toContain(t('tx.cost.one'));
    expect(html).toContain(t('tx.cost.free'));
  });

  it('a withheld question\'s refusal row shows the row\'s cost, the same as the row (bug 5)', () => {
    const html = drawer(row('refusal', 0), entry(3, released));
    expect(html).not.toContain(t('tx.cost.one'));
    expect(html).toContain(`Cost: ${t('tx.cost.free')}.`);
  });

  it('shows the cost the row shows when the caller gives one', () => {
    const html = drawer(row('probe', 0), entry(8, released), 1);
    expect(html).toContain(t('tx.cost.one'));
    expect(html).not.toContain(t('tx.cost.free'));
  });
});
