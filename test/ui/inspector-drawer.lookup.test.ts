// Live check 3 (2026-12-19), N1. The Inspector drawer said "The question text for this row is not in the transcript for
// this ticket." whenever the Ticket key filter was blank on the data owner's side, and always on the asking side, which
// keeps no transcript. A row's question is now looked up by the row's own id (`inspector.entry`); the drawer shows the
// ticket it found, the owner's transcript entry, or on the asking side the question as it was sent and the answer received.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { GateDecision, RowEntry, TranscriptEntry } from '@veil/core';
import { t } from '../../static/shared/copy';
import { DEMO_SECRET_QUESTION } from '../../static/shared/demo';
import { InspectorDrawer, QuestionPart, type Lookup } from '../../static/veil/InspectorDrawer';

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
const ENTRY: TranscriptEntry = {
  n: 9,
  ticket: 'SUPP-1',
  fileHash: '0'.repeat(64),
  probeId: ID,
  probeText: DEMO_SECRET_QUESTION,
  decision: released,
  answer: false,
  prevHash: '0'.repeat(64),
  hash: '9'.padStart(64, '0'),
};
const part = (kind: 'probe' | 'answer' | 'refusal' | 'disclosure', lookup: Lookup, entry?: TranscriptEntry): string =>
  render(createElement(QuestionPart, { kind, entry, lookup, cost: 1 }));
const found = (row: RowEntry): Lookup => ({ row, loading: false });

describe('QuestionPart: a row found by its own id (live check 3, N1)', () => {
  it('the data owner, no ticket filter: the ticket and the transcript entry with its answer', () => {
    const html = part('probe', found({ ticket: 'SUPP-1', entry: ENTRY }));
    expect(html).toContain(t('tx.insp.drawer.ticket', { key: 'SUPP-1' }));
    expect(html).toContain(t('tx.insp.drawer.probe'));
    expect(html).toContain(t('tx.insp.drawer.answer'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound'));
  });

  it('the asking side: its own question as sent, and the answer it received', () => {
    const html = part('answer', found({ ticket: 'SUPP-1', sent: { probeText: DEMO_SECRET_QUESTION, answer: false } }));
    expect(html).toContain(t('tx.insp.drawer.sent'));
    expect(html).toContain(t('tx.insp.drawer.answer'));
    expect(html).toContain(t('tx.insp.drawer.reveals'));
    expect(html).not.toContain(t('tx.insp.drawer.probe'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound'));
  });

  it('the asking side, a refused question: the question and no answer', () => {
    const html = part('refusal', found({ ticket: 'SUPP-1', sent: { probeText: DEMO_SECRET_QUESTION } }));
    expect(html).toContain(t('tx.insp.drawer.sent'));
    expect(html).toContain(t('tx.insp.drawer.noanswer'));
  });

  it('while looking: loading, not "not in the transcript"', () => {
    const html = part('probe', { loading: true });
    expect(html).toContain(t('tx.common.loading'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound'));
  });

  it('an id the lookup does not know: the not-found line; an error: the error', () => {
    expect(part('probe', found({}))).toContain(t('tx.insp.drawer.notfound'));
    expect(part('probe', { error: 'inspector: bad partner or row', loading: false })).toContain('inspector: bad partner or row');
  });

  it('a filtered transcript entry needs no lookup and shows no ticket line', () => {
    const html = part('probe', { loading: false }, ENTRY);
    expect(html).toContain(t('tx.insp.drawer.probe'));
    expect(html).not.toContain(t('tx.insp.drawer.ticket', { key: 'SUPP-1' }));
  });

  it('a row that is not about a question says nothing about question text', () => {
    expect(part('disclosure', { loading: false })).not.toContain(t('tx.insp.drawer.notfound'));
  });
});

describe('InspectorDrawer: first paint with no entry and a partner', () => {
  it('says it is loading, not that the question is missing', () => {
    const html = render(
      createElement(InspectorDrawer, {
        crossing: { n: 3, at: '2026-12-19T09:00:00Z', kind: 'probe', ref: ID, costBits: 1 },
        entry: undefined,
        partner: 'org-partner',
        onClose: () => undefined,
      }),
    );
    expect(html).toContain(t('tx.common.loading'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound'));
  });
});
