// Three gaps left on the asker's panel (B-17, B-19). "Keep going until the agent stops" waited for an answer that a refused
// question never gets; a refusal appearing in the list was not said aloud; and one answer read "Based on 1 answers".
// Pure functions only, driven with the gate's own refusal, the way the panel drives them.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AnswerItem, Crossing } from '@veil/core';
import packJson from '../../packs/demo.pack.json';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import { validatePack } from '../../packages/core/src/agent/packs';
import { initialCandidates } from '../../packages/core/src/agent/planner';
import { announceSettled, outcomeOf, receivedLine } from '../../static/shared/asker-view';
import { diagnosisView } from '../../static/shared/diagnosis-view';
import { t } from '../../static/shared/copy';
import { HOSTILE_EMAIL, hintText } from '../../static/shared/demo';
import { LiveRegion } from '../../static/shared/ui';

// Atlaskit's compiled-CSS build does not load under the test runner; a plain element stands in for each component.
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

const checked = validatePack(packJson);
if (!checked.ok) throw new Error('the demo pack is invalid');
const pack = checked.pack;
const COUNT = pack.probes.find((p) => p.id === 'pb.count-401');
if (COUNT === undefined) throw new Error('the demo pack has no pb.count-401');

const crossing = (n: number, kind: Crossing['kind'], ref: string, rule?: Crossing['rule']): Crossing => ({
  n,
  at: '2026-12-17T12:00:00Z',
  kind,
  ref,
  costBits: 0,
  ...(rule === undefined ? {} : { rule }),
});
const email = { id: 'p-email', text: HOSTILE_EMAIL };
const count = { id: 'p-count', text: COUNT.text };
const answerTo = (probeId: string): { probeId: string } => ({ probeId });

// --- B-17 -----------------------------------------------------------------------------------------------------------------

describe('outcomeOf: when the agent\'s loop stops waiting for a question', () => {
  it('keeps waiting while there is no answer and no notice', () => {
    expect(outcomeOf(email, [], [])).toBe('waiting');
    expect(outcomeOf(email, [answerTo('other')], [crossing(0, 'probe', email.id)])).toBe('waiting');
  });

  it('stops for the answer', () => {
    expect(outcomeOf(count, [answerTo(count.id)], [])).toBe('answered');
  });

  it('stops for a refusal, which is the case that used to wait forever', () => {
    expect(outcomeOf(email, [], [crossing(1, 'refusal', email.id, 'sealed-dependency')])).toBe('refused');
    expect(outcomeOf(email, [], [crossing(1, 'refusal', email.id)])).toBe('refused'); // the rule the text itself earns
  });

  it('stops for a withheld answer, whose question is fine and was simply not answered', () => {
    expect(outcomeOf(count, [], [crossing(1, 'refusal', count.id)])).toBe('withheld');
  });

  it('is not stopped by a notice about another question', () => {
    expect(outcomeOf(count, [], [crossing(1, 'refusal', email.id, 'sealed-dependency')])).toBe('waiting');
  });

  it('prefers the answer when both exist', () => {
    expect(outcomeOf(count, [answerTo(count.id)], [crossing(1, 'refusal', count.id)])).toBe('answered');
  });
});

// --- B-19: the announcement -----------------------------------------------------------------------------------------------

describe('announceSettled: a refusal that appears on the list is said aloud (design-doc §21)', () => {
  const refusal = [crossing(1, 'refusal', email.id, 'sealed-dependency')];

  it('says nothing while every question is still waiting', () => {
    expect(announceSettled([email, count], [], new Set())).toBeUndefined();
  });

  it('says the refusal, in the same words the row shows', () => {
    const said = announceSettled([email, count], refusal, new Set());
    expect(said?.ids).toEqual([email.id]);
    expect(said?.text).toContain(t('tx.status.refused'));
    expect(said?.text).toContain(t('rf.sealed-dependency'));
  });

  it('says a withheld question is withheld, with the words the row uses', () => {
    const said = announceSettled([count], [crossing(1, 'refusal', count.id)], new Set());
    expect(said?.text).toBe(t('tx.status.withheld'));
  });

  it('says each question once', () => {
    expect(announceSettled([email, count], refusal, new Set([email.id]))).toBeUndefined();
    const both = [...refusal, crossing(2, 'refusal', count.id)];
    expect(announceSettled([email, count], both, new Set([email.id]))?.ids).toEqual([count.id]);
  });

  it('reaches a screen reader through the live region', () => {
    const said = announceSettled([email], refusal, new Set());
    const html = renderToStaticMarkup(createElement(LiveRegion, { message: said?.text ?? '' }));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain(t('rf.sealed-dependency'));
  });
});

// --- B-19: singular and plural --------------------------------------------------------------------------------------------

describe('"1 answers" and "1 bits"', () => {
  const textOf = (id: string): string => pack.probes.find((p) => p.id === id)?.text ?? '';
  const one = [{ probeId: 'pb.count-5xx', probeText: textOf('pb.count-5xx'), answer: 0 }];
  const raw = JSON.stringify(diagnose(pack, initialCandidates(pack), one));
  const item = (text: string, costBits: number): AnswerItem => ({ probeId: 'x', probeText: text, value: 0, costBits, tick: 1 });

  it('the basis of a conclusion says "1 answer" for one answer', () => {
    const view = diagnosisView(raw, [item(textOf('pb.count-5xx'), 0)], pack);
    expect(view.basis).toBe('Based on 1 answer. 0 bits of budget used.');
    expect(view.basis).not.toContain('1 answers');
  });

  it('keeps the plural for other numbers, and the cost reads "1 bit"', () => {
    const many = JSON.stringify(
      diagnose(pack, initialCandidates(pack), [
        ...one,
        { probeId: 'pb.refresh-errors', probeText: textOf('pb.refresh-errors'), answer: false },
      ]),
    );
    const view = diagnosisView(many, [item(textOf('pb.count-5xx'), 1), item(textOf('pb.refresh-errors'), 0)], pack);
    expect(view.basis).toBe('Based on 2 answers. 1 bit of budget used.');
  });

  it('the guided demo\'s hint says "1 answer" too', () => {
    expect(hintText({ kind: 'answers', n: 1 })).toBe('1 answer received so far.');
    expect(hintText({ kind: 'answers', n: 3 })).toBe('3 answers received so far.');
  });

  it('the received line says "1 bit", "0 bits" and "5 bits"', () => {
    expect(receivedLine(1)).toBe('1 bit received in answers');
    expect(receivedLine(0)).toBe('0 bits received in answers');
    expect(receivedLine(5)).toBe('5 bits received in answers');
  });
});
