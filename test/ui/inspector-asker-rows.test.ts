// The asking site's Inspector and meter, as seen live on veil-partner (2026-12-18, live-check bugs 6 and 7).
// Bug 6: its own questions read "Question received" and the answers it got "Answer sent", and its 1-bit question row read
// "No cost". Bug 7: its ticket meter stayed at "0 of 16 used" after it spent a bit, because the ledger it reads is the data
// owner's and has no entry on a site that only asks; the charge reaches it as the cost of the answer.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing } from '@veil/core';
import { askerSpent } from '../../static/shared/asker-view';
import { t } from '../../static/shared/copy';
import { rowText, shownCost, TimelineTable } from '../../static/veil/TimelineTable';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const row = (n: number, kind: Crossing['kind'], ref: string, costBits: number, role?: 'asker'): Crossing => ({
  n,
  at: '2026-12-18T09:00:00Z',
  kind,
  ref,
  costBits,
  ...(role === undefined ? {} : { role }),
});

// The asker's timeline for two questions: one answered for 1 bit, one refused.
const ASKER: Crossing[] = [row(0, 'probe', 'q1', 0, 'asker'), row(1, 'answer', 'q1', 1, 'asker'), row(2, 'probe', 'q2', 0, 'asker'), row(3, 'refusal', 'q2', 0, 'asker')];
// The data owner's timeline for the same two.
const OWNER: Crossing[] = [row(0, 'probe', 'q1', 1), row(1, 'answer', 'q1', 1), row(2, 'refusal', 'q2', 0)];

describe('row words: the side that wrote the row', () => {
  it('the asker\'s own rows say "Question sent" and "Answer received"', () => {
    expect(t(rowText(ASKER[0] as Crossing))).toBe('Question sent');
    expect(t(rowText(ASKER[1] as Crossing))).toBe('Answer received');
    expect(t(rowText(ASKER[3] as Crossing))).toBe(t('tx.insp.row.refusal'));
  });

  it('the data owner\'s rows keep their words, and so do rows written before the side was recorded', () => {
    expect(OWNER.map((c) => t(rowText(c)))).toEqual([t('tx.insp.row.probe'), t('tx.insp.row.answer'), t('tx.insp.row.refusal')]);
  });

  it('the table draws them', () => {
    const html = renderToStaticMarkup(createElement(TimelineTable, { rows: ASKER, selected: undefined, onSelect: () => undefined }));
    expect(html).toContain('Question sent');
    expect(html).toContain('Answer received');
    expect(html).not.toContain(t('tx.insp.row.probe'));
    expect(html).not.toContain(t('tx.insp.row.answer'));
  });
});

describe('row cost: what the ledger recorded', () => {
  it('the asker\'s question row shows the charge its answer recorded; a refused one costs nothing', () => {
    expect(ASKER.map((c) => shownCost(c, ASKER))).toEqual([1, 1, 0, 0]);
  });

  it('the data owner\'s rows show what they hold', () => {
    expect(OWNER.map((c) => shownCost(c, OWNER))).toEqual([1, 1, 0]);
  });

  it('the table shows "1 bit" on the asker\'s question row', () => {
    const html = renderToStaticMarkup(createElement(TimelineTable, { rows: ASKER.slice(0, 2), selected: undefined, onSelect: () => undefined }));
    expect(html.split(t('tx.cost.one')).length - 1).toBe(2);
    expect(html).not.toContain(t('tx.cost.free'));
  });
});

describe('the asker\'s ticket meter (bug 7)', () => {
  it('counts the bits received in answers when this site holds no ledger entry (it only asks)', () => {
    expect(askerSpent(0, 1)).toBe(1);
  });

  it('keeps the ledger when this site is also the data owner (the guided demo), which never holds less', () => {
    expect(askerSpent(9, 7)).toBe(9);
    expect(askerSpent(0, 0)).toBe(0);
  });
});
