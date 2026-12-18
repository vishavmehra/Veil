// The Inspector draws a completion notice or a closing notice this site's own check refused (owner decision 2026-12-18, after
// item 83 did the same for a verified date): a row under "Local", and a drawer that says what this site did and why, from a closed
// list of codes. Drawn to markup, as `proof-rejected.row.test.ts` draws the date's row. The backend writes the rows for every
// reason: `test/backend/completion.rejected-row.test.ts` and `test/backend/closure.rejected-row.test.ts`. The two tables below are
// typed by the closed lists, so a code added there without a sentence decision here fails to compile.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ClosureNoticeRejection, CompletionNoticeRejection, Crossing } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import type { CopyId } from '../../static/shared/copy';
import { InspectorDrawer, RejectedClosureNote, RejectedCompletionNote } from '../../static/veil/InspectorDrawer';
import { KIND_TEXT, TimelineTable } from '../../static/veil/TimelineTable';

vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (p: Record<string, unknown> & { children?: ReactNode }) =>
      h('button', { 'aria-label': p['aria-label'], 'aria-expanded': p['aria-expanded'] }, p.children),
  };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const render = (node: ReactNode): string => renderToStaticMarkup(createElement('div', null, node)).replaceAll('&#x27;', "'"); // the markup escapes apostrophes; the copy has some
const row = (n: number, kind: Crossing['kind'], extra: Partial<Crossing> = {}): Crossing => ({
  n,
  at: '2026-12-18T09:00:00Z',
  kind,
  ref: `r${n}`,
  costBits: 0,
  ...extra,
});
const completionRow = (code: CompletionNoticeRejection): Crossing => row(5, 'completion-rejected', { rejectedCompletion: code });
const closureRow = (code: ClosureNoticeRejection): Crossing => row(6, 'closure-rejected', { rejectedClosure: code });

// The sentence each code is given: its own, else its family's. A new code is a type error here until it is placed.
const CW = 'tx.insp.complrej.why';
const COMPLETION_SENTENCE: Record<CompletionNoticeRejection, CopyId> = {
  malformed: `${CW}.malformed`,
  'partner-flagged': `${CW}.partner-flagged`,
  'not-answered': `${CW}.not-answered`,
  'already-held': `${CW}.already-held`,
  'wrong-log': `${CW}.head`,
  'bad-head-time': `${CW}.head`,
  'head-bad-signature': `${CW}.head`,
  'head-root-mismatch': `${CW}.head`,
  'head-rollback': `${CW}.head`,
  'head-missing-proof': `${CW}.head`,
  'head-inconsistent': `${CW}.head`,
  'head-unknown-partner': `${CW}.head`,
  'head-flagged': `${CW}.head`,
  'untrusted-head': `${CW}.event`,
  'bad-head': `${CW}.event`,
  'inclusion-mismatch': `${CW}.event`,
  'bad-leaf': `${CW}.event`,
  'leaf-not-in-log': `${CW}.event`,
  'unknown-partner': `${CW}.event`,
  flagged: `${CW}.event`,
  'no-pin': `${CW}.event`,
  'wrong-leaf': `${CW}.wrong-leaf`,
  'not-a-day': `${CW}.day`,
  'before-plan': `${CW}.day`,
  'outside-window': `${CW}.day`,
  'after-head': `${CW}.day`,
};
const KW = 'tx.insp.closrej.why';
const CLOSURE_SENTENCE: Record<ClosureNoticeRejection, CopyId> = {
  malformed: `${KW}.malformed`,
  'partner-not-active': `${KW}.partner-not-active`,
  'partner-flagged': `${KW}.partner-flagged`,
  'not-an-exchange': `${KW}.not-an-exchange`,
  'head-bad-signature': `${KW}.head`,
  'head-root-mismatch': `${KW}.head`,
  'head-rollback': `${KW}.head`,
  'head-missing-proof': `${KW}.head`,
  'head-inconsistent': `${KW}.head`,
  'head-unknown-partner': `${KW}.head`,
  'head-flagged': `${KW}.head`,
  'untrusted-head': `${KW}.event`,
  'bad-head': `${KW}.event`,
  'inclusion-mismatch': `${KW}.event`,
  'bad-leaf': `${KW}.event`,
  'leaf-not-in-log': `${KW}.event`,
  'unknown-partner': `${KW}.event`,
  flagged: `${KW}.event`,
  'no-pin': `${KW}.event`,
  'wrong-closing-record': `${KW}.wrong-closing-record`,
};

describe('the table', () => {
  const html = render(
    createElement(TimelineTable, {
      rows: [row(1, 'completion'), row(2, 'closed'), completionRow('after-head'), closureRow('not-an-exchange')],
      selected: undefined,
      onSelect: () => undefined,
    }),
  );
  const cells = (n: number): { local: string; cross: string } => {
    const tr = html.split('<tr ').find((x) => x.includes(`<th scope="row" class="vl-num">${n}</th>`)) ?? '';
    return {
      local: /<td class="vl-lane-local">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
      cross: /<td class="vl-lane-cross">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
    };
  };

  it('puts a refused notice under Local, in words, and a notice that crossed under Crossed', () => {
    expect(cells(5)).toEqual({ local: COPY['tx.insp.row.completion.rejected'], cross: '' });
    expect(cells(6)).toEqual({ local: COPY['tx.insp.row.closure.rejected'], cross: '' });
    expect(cells(1)).toEqual({ local: '', cross: COPY['tx.insp.row.completion'] });
    expect(cells(2)).toEqual({ local: '', cross: COPY['tx.insp.row.closed'] });
    expect(html).toMatch(/data-crossed="false" data-kind="completion-rejected"/);
    expect(html).toMatch(/data-crossed="false" data-kind="closure-rejected"/);
  });

  it('names each row for what it is: not a verified date, and not a notice this site holds', () => {
    expect(KIND_TEXT['completion-rejected']).toBe('tx.insp.row.completion.rejected');
    expect(KIND_TEXT['closure-rejected']).toBe('tx.insp.row.closure.rejected');
    expect(t('tx.insp.row.completion.rejected')).toBe('Completion notice not accepted');
    expect(t('tx.insp.row.closure.rejected')).toBe('Closing notice not accepted');
    for (const kind of ['completion-rejected', 'closure-rejected'] as const) {
      expect(t(KIND_TEXT[kind])).not.toBe(t('tx.insp.row.proof.rejected'));
    }
  });
});

describe('the drawer', () => {
  const drawer = (c: Crossing): string => render(createElement(InspectorDrawer, { crossing: c, entry: undefined, onClose: () => undefined }));

  it('says, for a completion notice, what this site did, why, the code, and that the sender was not told', () => {
    const html = drawer(completionRow('outside-window'));
    expect(html).toContain(t('tx.insp.drawer.title', { n: 5 }));
    expect(html).toContain(t('tx.insp.row.completion.rejected'));
    expect(html).toContain(t('tx.insp.complrej.lead'));
    expect(html).toContain(t('tx.insp.complrej.why.day'));
    expect(html).toContain(t('tx.insp.proofrej.code', { code: 'outside-window' }));
    expect(html).toContain('The sender was not told that it was refused.');
    expect(html).not.toContain(t('tx.insp.proofrej.lead')); // it is not a verified date
    expect(html).not.toContain(t('tx.insp.closrej.lead'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound')); // there is no question text to look for
  });

  it('says, for a closing notice, what this site did, why, the code, and that the sender was not told', () => {
    const html = drawer(closureRow('wrong-closing-record'));
    expect(html).toContain(t('tx.insp.drawer.title', { n: 6 }));
    expect(html).toContain(t('tx.insp.row.closure.rejected'));
    expect(html).toContain(t('tx.insp.closrej.lead'));
    expect(html).toContain(t('tx.insp.closrej.why.wrong-closing-record'));
    expect(html).toContain(t('tx.insp.proofrej.code', { code: 'wrong-closing-record' }));
    expect(html).toContain('The sender was not told that it was refused.');
    expect(html).not.toContain(t('tx.insp.proofrej.lead'));
    expect(html).not.toContain(t('tx.insp.complrej.lead'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound'));
  });

  it('draws nothing of either kind for a row that is not a refused notice', () => {
    for (const kind of ['head', 'completion', 'closed'] as const) {
      const html = drawer(row(2, kind));
      expect(html, kind).not.toContain(t('tx.insp.complrej.lead'));
      expect(html, kind).not.toContain(t('tx.insp.closrej.lead'));
      expect(html, kind).not.toContain(t('tx.insp.proofrej.silent'));
    }
  });
});

describe('the sentence for a code', () => {
  const completion = (code: CompletionNoticeRejection): string => render(createElement(RejectedCompletionNote, { code }));
  const closure = (code: ClosureNoticeRejection): string => render(createElement(RejectedClosureNote, { code }));

  for (const code of Object.keys(COMPLETION_SENTENCE) as CompletionNoticeRejection[]) {
    it(`completion notice, ${code}: its sentence, the code, and nothing left open`, () => {
      const html = completion(code);
      expect(html).toContain(t(COMPLETION_SENTENCE[code]));
      expect(html).toContain(code);
      expect(html).not.toMatch(/\{[a-z]+\}/);
      expect(html).not.toContain(t('tx.insp.complrej.why.default')); // every code has a sentence of its own or its family's
    });
  }

  for (const code of Object.keys(CLOSURE_SENTENCE) as ClosureNoticeRejection[]) {
    it(`closing notice, ${code}: its sentence, the code, and nothing left open`, () => {
      const html = closure(code);
      expect(html).toContain(t(CLOSURE_SENTENCE[code]));
      expect(html).toContain(code);
      expect(html).not.toMatch(/\{[a-z]+\}/);
      expect(html).not.toContain(t('tx.insp.closrej.why.default'));
    });
  }

  it('is a plain default for a code with no sentence, and the code is still shown', () => {
    // Not a code of today's lists: what a later one gets until it is placed (and the tables above fail to compile until then).
    const later = 'a-later-code';
    expect(completion(later as CompletionNoticeRejection)).toContain(t('tx.insp.complrej.why.default'));
    expect(completion(later as CompletionNoticeRejection)).toContain(later);
    expect(closure(later as ClosureNoticeRejection)).toContain(t('tx.insp.closrej.why.default'));
    expect(closure(later as ClosureNoticeRejection)).toContain(later);
  });

  it('every sentence the tables name exists in the copy, and none claims more than this site did', () => {
    const ids = new Set<CopyId>([...Object.values(COMPLETION_SENTENCE), ...Object.values(CLOSURE_SENTENCE)]);
    for (const id of ids) {
      expect(Object.hasOwn(COPY, id), id).toBe(true);
      expect(COPY[id], id).not.toMatch(/\b(proves?|proof|proved|verified|delivered|delivery|tamper|guarantee)/i);
    }
    for (const id of ['tx.insp.complrej.lead', 'tx.insp.closrej.lead', 'tx.insp.row.completion.rejected', 'tx.insp.row.closure.rejected'] as const) {
      expect(COPY[id], id).not.toMatch(/\b(proves?|proof|proved|verified|delivered|delivery|tamper|guarantee)/i);
    }
  });
});
