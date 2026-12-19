// Live check 3 (2026-12-19), N3: the customer refused a question ("Refused: this ticket is shared with a different partner.")
// and the vendor's own Inspector said "Question refused · No cost", but the vendor's panel said "Withheld. No answer was
// sent. Its cost still counts." with "Checking the question" left in its live region. A refusal charges nothing (I-2), so
// that line was a false claim on screen (I-7). The asker's notice row says what the notice said (D-230: `role: 'asker'`,
// and `withheld: true` only when withheld); no rule travels with it (D-58), so refused and withheld are told apart by the
// notice, never by a missing rule.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing } from '@veil/core';
import { noticeAnnouncement } from '../../static/shared/a11y';
import { alreadySettled, announceSettled, outcomeOf, sentStatus } from '../../static/shared/asker-view';
import { COPY, t } from '../../static/shared/copy';
import { HOSTILE_EMAIL } from '../../static/shared/demo';
import { RefusalNote } from '../../static/shared/ui';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

/** A question whose own text the gate releases (a Secret `same`), as in the live run. */
const COOKIE = { id: 'p-cookie', text: 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool' };
const EMAIL = { id: 'p-email', text: HOSTILE_EMAIL };

const notice = (ref: string, extra: Partial<Crossing> = {}): Crossing => ({
  n: 7,
  at: '2026-12-19T00:30:00Z',
  kind: 'refusal',
  ref,
  costBits: 0,
  ...extra,
});
/** The row `receiveDecisionNotice` writes on the asking site: refused, and withheld. */
const refusedHere = (ref: string): Crossing => notice(ref, { role: 'asker' });
const withheldHere = (ref: string): Crossing => notice(ref, { role: 'asker', withheld: true });

describe('sentStatus reads the notice, not a missing rule (N3)', () => {
  it('a refusal notice for a question its text would release is refused, with no rule named', () => {
    expect(sentStatus(COOKIE, [refusedHere(COOKIE.id)])).toEqual({ kind: 'refused' });
    expect(outcomeOf(COOKIE, [], [refusedHere(COOKIE.id)])).toBe('refused');
  });

  it('a withheld notice is withheld', () => {
    expect(sentStatus(COOKIE, [withheldHere(COOKIE.id)])).toEqual({ kind: 'withheld' });
  });

  it('a refusal notice keeps the rule the text earns, when it earns one', () => {
    expect(sentStatus(EMAIL, [refusedHere(EMAIL.id)])).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it("over loopback the owner's own row names the rule, and it wins", () => {
    const rows = [notice(COOKIE.id, { rule: 'wrong-partner' }), refusedHere(COOKIE.id)];
    expect(sentStatus(COOKIE, rows)).toEqual({ kind: 'refused', rule: 'wrong-partner' });
    expect(sentStatus(COOKIE, [notice(COOKIE.id, { withheld: true }), withheldHere(COOKIE.id)])).toEqual({ kind: 'withheld' });
  });

  it('a nameless row with no role (written before D-230) still reads as before (N9: old rows keep old words)', () => {
    expect(sentStatus(COOKIE, [notice(COOKIE.id)])).toEqual({ kind: 'withheld' });
  });
});

describe('what the vendor sees and hears for that refusal', () => {
  const draw = (rule: Crossing['rule']): string => renderToStaticMarkup(createElement(RefusalNote, { rule, detail: '' }));

  it('the row says Refused and that a refusal costs nothing, never that its cost counts', () => {
    const status = sentStatus(COOKIE, [refusedHere(COOKIE.id)]);
    const html = draw(status.kind === 'refused' ? status.rule : undefined);
    expect(html).toContain(t('tx.status.refused'));
    expect(html).toContain('refused this question. A refused question costs nothing.'); // the apostrophe is escaped in markup
    expect(html).not.toContain('Withheld');
    expect(html).not.toContain('cost still counts');
    expect(COPY['tx.panel.refused.unnamed']).not.toMatch(/cost still counts|withheld/i);
  });

  it('a named rule keeps its own words', () => {
    expect(draw('sealed-dependency')).toContain(COPY['rf.sealed-dependency']);
  });

  it('the live region says Refused, for the notice and for the list', () => {
    const said = `${t('tx.status.refused')}. ${t('tx.panel.refused.unnamed')}`;
    expect(noticeAnnouncement(COOKIE, refusedHere(COOKIE.id))).toBe(said);
    expect(announceSettled([COOKIE], [refusedHere(COOKIE.id)], new Set())).toEqual({ text: said, ids: [COOKIE.id] });
  });
});

describe('"Checking the question" does not stay in the live region (N3)', () => {
  it('a question asked on this screen is said once settled, even when its notice came before the first read', () => {
    const rows = [refusedHere(COOKIE.id)];
    const told = alreadySettled([COOKIE], rows, new Set([COOKIE.id]));
    expect(told.has(COOKIE.id)).toBe(false);
    expect(announceSettled([COOKIE], rows, told)?.ids).toEqual([COOKIE.id]);
  });

  it('a question settled before this screen opened is not read out again', () => {
    const rows = [refusedHere(COOKIE.id), withheldHere(EMAIL.id)];
    const told = alreadySettled([COOKIE, EMAIL], rows, new Set());
    expect(announceSettled([COOKIE, EMAIL], rows, told)).toBeUndefined();
  });
});
