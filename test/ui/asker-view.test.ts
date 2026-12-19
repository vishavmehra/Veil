// The vendor panel's own words (task p0-asker-display): the agent's conclusion is text, never the JSON it travelled as,
// and a question the customer refused is shown as refused instead of "being answered". Pure functions only, driven with
// the shipped pack and the gate's own checker, the way the guided demo drives them.
import { describe, expect, it } from 'vitest';
import type { AnswerItem, Crossing } from '@veil/core';
import packJson from '../../packs/demo.pack.json';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import { validatePack } from '../../packages/core/src/agent/packs';
import type { GatedHistory, Pack } from '../../packages/core/src/agent/packs';
import { initialCandidates } from '../../packages/core/src/agent/planner';
import { answerLine, sentStatus } from '../../static/shared/asker-view';
import { diagnosisView } from '../../static/shared/diagnosis-view';
import type { DiagnosisView } from '../../static/shared/diagnosis-view';
import { COPY, t } from '../../static/shared/copy';
import { HOSTILE_EMAIL } from '../../static/shared/demo';

const checked = validatePack(packJson);
if (!checked.ok) throw new Error('the demo pack is invalid');
const pack: Pack = checked.pack;
const textOf = (id: string): string => pack.probes.find((p) => p.id === id)?.text ?? '';

/** What the guided demo's agent ends up with for the planted cause: four answers, none of them about a Secret value. */
const PLANTED: GatedHistory = [
  { probeId: 'pb.count-5xx', probeText: textOf('pb.count-5xx'), answer: 0 },
  { probeId: 'pb.refresh-errors', probeText: textOf('pb.refresh-errors'), answer: false },
  { probeId: 'pb.401-soon-after-refresh', probeText: textOf('pb.401-soon-after-refresh'), answer: 1 },
  { probeId: 'pb.401-long-after-refresh', probeText: textOf('pb.401-long-after-refresh'), answer: 0 },
];
const item = (h: GatedHistory[number], costBits = 0): AnswerItem => ({
  probeId: `ulid-${h.probeId}`,
  probeText: h.probeText,
  value: h.answer,
  costBits,
  tick: 1,
});
const received = PLANTED.map((h) => item(h));

/** Every string a person can read in a view. */
const visible = (v: DiagnosisView): string[] => [
  v.headline, v.title, v.explain, v.fix, v.basis, ...v.possible, ...v.cited.flatMap((c) => [c.question, c.answer]),
];

describe('answerLine', () => {
  it('puts a yes/no answer in words', () => {
    expect(answerLine(item(PLANTED[1] as GatedHistory[number]))).toBe('No');
  });

  it('never shows JSON, even for a question that does not read', () => {
    const odd: AnswerItem = { probeId: 'x', probeText: 'not a question', value: [1, 0], costBits: 0, tick: 0 };
    expect(answerLine(odd)).toBe('1, 0');
  });
});

describe('diagnosisView: the agent stopped with a cause', () => {
  const raw = JSON.stringify(diagnose(pack, initialCandidates(pack), PLANTED)); // exactly what `agent.next` sends
  const view = diagnosisView(raw, received, pack);

  it('is the case seen live: the raw text is JSON with a cause id', () => {
    expect(raw).toContain('"cause":"cz.old-cookie"');
  });

  it('says the cause in the pack\'s words, with what it means and what to check', () => {
    expect(view.kind).toBe('cause');
    expect(view.headline).toBe(t('tx.panel.diagnosis.title'));
    expect(view.title).toBe('The old session cookie is still sent after a refresh');
    expect(view.explain).toContain('previous session cookie');
    expect(view.fix).toBe('What to check: Check that the client replaces its stored session cookie as soon as a refresh response arrives.');
  });

  it('lists each answer it rests on, as the question and the answer in words (AT-14)', () => {
    expect(view.cited.map((c) => c.question)).toEqual(PLANTED.map((h) => h.probeText));
    expect(view.cited.map((c) => c.answer)).toEqual(['Exactly 0', 'No', 'Between 1 and 4', 'Exactly 0']);
  });

  it('gives the basis from the template: how many answers, how many bits', () => {
    expect(view.basis).toBe('Based on 4 answers. 0 bits of budget used.');
    const spent = diagnosisView(raw, [item(PLANTED[0] as GatedHistory[number], 1), ...received.slice(1)], pack);
    expect(spent.basis).toBe('Based on 4 answers. 1 bit of budget used.');
  });

  it('shows no JSON and no id anywhere a person reads', () => {
    for (const text of visible(view)) {
      expect(text).not.toMatch(/[{}]|"kind"|"cause"|cz\.|pb\./);
    }
  });

  it('still names the cause before the answers have been listed (the list fills in as they arrive)', () => {
    const early = diagnosisView(raw, [], pack);
    expect(early.title).toBe(view.title);
    expect(early.cited).toEqual([]);
    expect(early.basis).toBe('Based on 4 answers. 0 bits of budget used.');
  });
});

describe('diagnosisView: the agent did not settle on one cause', () => {
  it('says so, and lists the causes that still fit by title', () => {
    const raw = JSON.stringify(diagnose(pack, initialCandidates(pack), []));
    const view = diagnosisView(raw, [], pack);
    expect(view.kind).toBe('undetermined');
    expect(view.headline).toBe(COPY['tx.panel.diagnosis.undetermined']);
    expect(view.title).toBe('');
    expect(view.possible).toEqual(pack.causes.map((c) => c.title));
    expect(view.basis).toBe(''); // it rests on no answer, so it does not say "based on 0 answers"
    for (const text of visible(view)) expect(text).not.toMatch(/[{}]|cz\./);
  });
});

describe('diagnosisView: whatever else arrives', () => {
  const stopped = t('tx.panel.diagnosis.unreadable');

  it.each([
    ['text that is not JSON', 'the agent stopped'],
    ['JSON that is not an object', '42'],
    ['an unknown kind', '{"kind":"guess","citations":[]}'],
    ['a cause this pack does not have', '{"kind":"cause","cause":"cz.not-in-pack","citations":[]}'],
    ['citations that are not text', '{"kind":"cause","cause":"cz.old-cookie","citations":[1]}'],
    ['nothing at all', ''],
  ])('says the conclusion could not be shown for %s, and does not echo it', (_name, raw) => {
    const view = diagnosisView(raw, received, pack);
    expect(view.kind).toBe('unreadable');
    expect(view.headline).toBe(stopped);
    expect(visible(view).join(' ')).not.toContain('cz.');
    expect(visible(view).join(' ')).not.toContain(raw === '' ? '\u0000' : raw);
  });

  it('reads the shipped pack by default', () => {
    const raw = JSON.stringify(diagnose(pack, initialCandidates(pack), PLANTED));
    expect(diagnosisView(raw, received).title).toBe('The old session cookie is still sent after a refresh');
  });
});

// --- a question the customer refused ---------------------------------------------------------------------------------------

const crossing = (n: number, kind: Crossing['kind'], ref: string, rule?: Crossing['rule']): Crossing => ({
  n,
  at: '2026-12-17T12:00:00Z',
  kind,
  ref,
  costBits: 0,
  ...(rule === undefined ? {} : { rule }),
});
const email = { id: 'p-email', text: HOSTILE_EMAIL };
const count = { id: 'p-count', text: textOf('pb.count-401') };

describe('sentStatus: the seen-live bug (a refused question listed as "being answered")', () => {
  it('is waiting while nothing has come back, and the question\'s own "sent" row is not a notice', () => {
    expect(sentStatus(email, [])).toEqual({ kind: 'waiting' });
    expect(sentStatus(email, [crossing(0, 'probe', email.id), crossing(1, 'head', '3')])).toEqual({ kind: 'waiting' });
  });

  it('is refused, with the rule, once the customer\'s refusal is on the timeline', () => {
    const rows = [crossing(0, 'probe', email.id), crossing(1, 'refusal', email.id, 'sealed-dependency')];
    expect(sentStatus(email, rows)).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it('takes the rule from whichever row names it (the notice this site recorded has none)', () => {
    const rows = [crossing(1, 'refusal', email.id), crossing(2, 'refusal', email.id, 'sealed-dependency')];
    expect(sentStatus(email, rows)).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it('works out the rule from the question\'s text when only the nameless notice arrived (two sites)', () => {
    expect(sentStatus(email, [crossing(1, 'refusal', email.id)])).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it('ignores a rule it has no words for, and uses the text instead', () => {
    const rows = [crossing(1, 'refusal', email.id, 'made-up' as Crossing['rule'])];
    expect(sentStatus(email, rows)).toEqual({ kind: 'refused', rule: 'sealed-dependency' });
  });

  it('is withheld when a notice came for a question the gate would have released (declined or failed, D-30)', () => {
    expect(sentStatus(count, [crossing(1, 'refusal', count.id)])).toEqual({ kind: 'withheld' });
  });

  it('is about this question only', () => {
    expect(sentStatus(count, [crossing(1, 'refusal', email.id, 'sealed-dependency')])).toEqual({ kind: 'waiting' });
  });

  it('has words for every state, taken from copy.ts', () => {
    const s = sentStatus(email, [crossing(1, 'refusal', email.id, 'sealed-dependency')]);
    expect(s.kind === 'refused' && s.rule !== undefined && t(`rf.${s.rule}`, { max: 8 })).toBe(COPY['rf.sealed-dependency']);
    expect(COPY['tx.status.withheld']).toContain('Withheld');
  });
});
