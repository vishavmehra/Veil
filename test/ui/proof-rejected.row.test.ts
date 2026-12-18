// The Inspector draws a verified date this site's own check refused (owner decision 2026-12-18 on D-138, B-52): a row under
// "Local", and a drawer that says what this site did and why, from a closed list of codes. Drawn to markup, as
// `a11y.markup.test.ts` draws the table. The backend writes the row for every reason: `test/backend/proof.rejected-row.test.ts`.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Crossing, ProofRejection } from '@veil/core';
import { COPY, t } from '../../static/shared/copy';
import { InspectorDrawer, RejectedProofNote } from '../../static/veil/InspectorDrawer';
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
const rejected = (code: ProofRejection): Crossing => row(4, 'proof-rejected', { rejected: code });

describe('the table', () => {
  const html = render(createElement(TimelineTable, { rows: [row(1, 'proof'), rejected('too-soon')], selected: undefined, onSelect: () => undefined }));
  const cells = (n: number): { local: string; cross: string } => {
    const tr = html.split('<tr ').find((x) => x.includes(`<th scope="row" class="vl-num">${n}</th>`)) ?? '';
    return {
      local: /<td class="vl-lane-local">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
      cross: /<td class="vl-lane-cross">([^<]*)<\/td>/.exec(tr)?.[1] ?? '',
    };
  };

  it('puts a refused date under Local, in words, and a date that crossed under Crossed', () => {
    expect(cells(4)).toEqual({ local: COPY['tx.insp.row.proof.rejected'], cross: '' });
    expect(cells(1)).toEqual({ local: '', cross: COPY['tx.insp.row.proof'] });
    expect(html).toMatch(/data-crossed="false" data-kind="proof-rejected"/);
  });

  it('names the row without saying it is a date this site holds', () => {
    expect(KIND_TEXT['proof-rejected']).toBe('tx.insp.row.proof.rejected');
    expect(t('tx.insp.row.proof.rejected')).toBe('Verified date not accepted');
  });
});

describe('the drawer', () => {
  const drawer = (c: Crossing): string => render(createElement(InspectorDrawer, { crossing: c, entry: undefined, onClose: () => undefined }));

  it('says what this site did, why, the code, and that the sender was not told', () => {
    const html = drawer(rejected('head-rollback'));
    expect(html).toContain(t('tx.insp.drawer.title', { n: 4 }));
    expect(html).toContain(t('tx.insp.row.proof.rejected'));
    expect(html).toContain(t('tx.insp.proofrej.lead'));
    expect(html).toContain(t('tx.insp.proofrej.why.head'));
    expect(html).toContain(t('tx.insp.proofrej.code', { code: 'head-rollback' }));
    expect(html).toContain(t('tx.insp.proofrej.silent'));
    expect(html).not.toContain(t('tx.insp.drawer.notfound')); // there is no question text to look for
  });

  it('draws nothing of the kind for a row that is not a refused date', () => {
    const html = drawer(row(2, 'head'));
    expect(html).not.toContain(t('tx.insp.proofrej.lead'));
  });
});

describe('the sentence for a code', () => {
  const note = (code: ProofRejection): string => render(createElement(RejectedProofNote, { code }));

  it('is the code\'s own when it has one', () => {
    expect(note('too-soon')).toContain(t('tx.insp.proofrej.why.too-soon'));
    expect(note('already-answered')).toContain(t('tx.insp.proofrej.why.already-answered'));
    expect(note('proof-does-not-verify')).toContain(t('tx.insp.proofrej.why.proof-does-not-verify'));
  });

  it('is the family\'s for a history-fingerprint code and for anything inside a sub-supplier date', () => {
    for (const code of ['wrong-log', 'head-bad-signature', 'head-root-mismatch', 'head-rollback', 'head-missing-proof'] as const) {
      expect(note(code), code).toContain(t('tx.insp.proofrej.why.head'));
    }
    for (const code of ['upstream-key-mismatch', 'upstream-leaf-not-in-log', 'upstream-proof-does-not-verify', 'upstream-snapshot-too-old'] as const) {
      expect(note(code), code).toContain(t('tx.insp.proofrej.why.upstream'));
      expect(note(code), code).not.toContain(t('tx.insp.proofrej.why.too-soon'));
    }
  });

  it('is a plain default for a code with no sentence, and the code is still shown', () => {
    for (const code of ['commitment-mismatch', 'bound-not-on-ladder', 'unknown-circuit', 'no-verification-key'] as const) {
      expect(note(code), code).toContain(t('tx.insp.proofrej.why.default'));
      expect(note(code), code).toContain(code);
    }
  });

  it('never leaves a placeholder open, and shows only the code, not anything a sender wrote', () => {
    for (const code of ['malformed', 'partner-flagged', 'not-requested', 'snapshot-too-old', 'head-flagged'] as const) {
      expect(note(code), code).not.toMatch(/\{[a-z]+\}/);
    }
  });
});
