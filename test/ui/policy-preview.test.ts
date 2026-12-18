// The policy form's two helpers (roadmap §2.2 #4): presets fill the form, the preview shows how the gate treats the
// sample questions under the draft. Both are pure and read question text and the schema only, so no browser is needed.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TICKET_BUDGET_BITS, POLICY_PRESETS, SCHEMAS } from '@veil/core';
import type { PolicyPreset } from '@veil/core';
import demoPack from '../../packs/demo.pack.json';
import { COPY, t } from '../../static/shared/copy';
import type { PolicyValue } from '../../static/shared/PolicyForm';
import {
  afterSave,
  pickPreset,
  presetNote,
  presetTitle,
  previewPolicy,
  sampleQuestions,
} from '../../static/shared/policy-preview';

const DEFAULT: PolicyValue = { schemaId: 'har/1', budgetBits: DEFAULT_TICKET_BUDGET_BITS, overrides: {} };
const preset = (id: string): PolicyPreset => {
  const p = POLICY_PRESETS.find((x) => x.id === id);
  if (p === undefined) throw new Error(`no preset ${id}`);
  return p;
};
const COOKIE = 'pb.cookie-unchanged';
const decisionOf = (v: PolicyValue, saved: PolicyValue | undefined, id: string) =>
  previewPolicy(v, saved)?.rows.find((r) => r.id === id)?.decision;

describe('sampleQuestions', () => {
  it('are the pack questions, in the pack order, for the kind of file the pack was written for', () => {
    expect(sampleQuestions('har/1')).toEqual(demoPack.probes.map((p) => ({ id: p.id, text: p.text })));
  });

  it('are none for any other kind of file: a question written for another kind says nothing about the policy', () => {
    expect(sampleQuestions('lines/1')).toEqual([]);
    expect(sampleQuestions('zip/9')).toEqual([]);
  });
});

describe('pickPreset', () => {
  it('Strict seals the Secret fields and sets the budget, and keeps the kind of file', () => {
    const next = pickPreset(preset('pl.strict'), DEFAULT, undefined);
    expect(next.schemaId).toBe('har/1');
    expect(next.budgetBits).toBe(preset('pl.strict').budgetBits);
    expect(Object.keys(next.overrides).sort()).toEqual(
      ['header.authorization', 'header.cookie', 'header.set-cookie', 'req_body', 'res_body'],
    );
    expect(Object.values(next.overrides).every((l) => l === 'sealed')).toBe(true);
  });

  it('starts from what is saved, never below it, whatever the draft shows', () => {
    const saved: PolicyValue = { ...DEFAULT, overrides: { status: 'secret' } };
    const draftWithoutIt: PolicyValue = { ...DEFAULT, overrides: {} };
    expect(pickPreset(preset('pl.default'), draftWithoutIt, saved).overrides).toEqual({ status: 'secret' });
  });

  it('drops the draft changes that were never saved, because a preset starts the form over', () => {
    const draft: PolicyValue = { ...DEFAULT, overrides: { method: 'secret' } };
    expect(pickPreset(preset('pl.default'), draft, undefined).overrides).toEqual({});
  });

  it('on a kind of file it does not know sets only the budget', () => {
    const odd: PolicyValue = { schemaId: 'zip/9', budgetBits: 3, overrides: { x: 'secret' } };
    expect(pickPreset(preset('pl.wide'), odd, undefined)).toEqual({ ...odd, budgetBits: preset('pl.wide').budgetBits });
  });

  it('yields a form the server accepts: a budget in range and only raises of fields the kind of file has', () => {
    for (const p of POLICY_PRESETS) {
      for (const schema of Object.values(SCHEMAS)) {
        const next = pickPreset(p, { ...DEFAULT, schemaId: schema.id }, undefined);
        expect(Number.isInteger(next.budgetBits) && next.budgetBits >= 0).toBe(true);
        expect(afterSave(next, undefined).overrides).toEqual(next.overrides); // nothing the server would drop
      }
    }
  });
});

describe('afterSave: the server merges label changes (SEC-01), it does not replace them', () => {
  it('keeps a saved change the draft no longer lists', () => {
    const saved: PolicyValue = { ...DEFAULT, overrides: { status: 'secret' } };
    expect(afterSave(DEFAULT, saved).overrides).toEqual({ status: 'secret' });
  });

  it('leaves the draft alone when there is nothing saved', () => {
    const draft: PolicyValue = { ...DEFAULT, overrides: { method: 'secret' } };
    expect(afterSave(draft, undefined)).toEqual(draft);
  });
});

describe('previewPolicy', () => {
  it('takes the draft and what is saved, and nothing that could carry a file', () => {
    expect(previewPolicy.length).toBe(2);
  });

  it('under the standard policy answers every sample question and spends the one Secret bit', () => {
    const res = previewPolicy(DEFAULT, undefined);
    expect(res?.rows).toHaveLength(demoPack.probes.length);
    expect(res?.releasedCount).toBe(demoPack.probes.length);
    expect(res?.spentBits).toBe(1);
    expect(res?.budgetBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
  });

  it('under Strict refuses the cookie question as a Sealed dependency and says so', () => {
    const strict = pickPreset(preset('pl.strict'), DEFAULT, undefined);
    expect(decisionOf(strict, undefined, COOKIE)).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    expect(previewPolicy(strict, undefined)?.releasedCount).toBe(demoPack.probes.length - 1);
  });

  it('with a zero budget refuses the question that costs a bit, as over budget', () => {
    expect(decisionOf({ ...DEFAULT, budgetBits: 0 }, undefined, COOKIE)).toMatchObject({
      kind: 'refuse',
      rule: 'budget-exceeded',
    });
  });

  it('shows a saved label change as still in force when the form removes it', () => {
    const saved: PolicyValue = { ...DEFAULT, overrides: { 'header.cookie': 'sealed' } };
    expect(decisionOf(DEFAULT, saved, COOKIE)).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    expect(decisionOf(DEFAULT, undefined, COOKIE)).toMatchObject({ kind: 'release' });
  });

  it('does not show a loosening the server would refuse', () => {
    const lowered: PolicyValue = { ...DEFAULT, overrides: { 'header.cookie': 'public' } };
    expect(decisionOf(lowered, undefined, COOKIE)).toEqual(decisionOf(DEFAULT, undefined, COOKIE));
  });

  it('is undefined where there is nothing to run, so the form says so instead of showing an empty table', () => {
    expect(previewPolicy({ ...DEFAULT, schemaId: 'lines/1' }, undefined)).toBeUndefined();
    expect(previewPolicy({ ...DEFAULT, schemaId: 'zip/9' }, undefined)).toBeUndefined();
  });

  it('is the same for the same draft: no clock, no randomness, nothing read', () => {
    expect(previewPolicy(DEFAULT, undefined)).toEqual(previewPolicy(DEFAULT, undefined));
  });
});

describe('preset wording', () => {
  it('has a name and a note for every preset, and the note states the preset budget from the preset, not from text', () => {
    for (const p of POLICY_PRESETS) {
      expect(presetTitle(p.id).length).toBeGreaterThan(0);
      expect(presetNote(p)).toContain(String(p.budgetBits));
      expect(presetNote(p)).not.toContain('{b}');
    }
  });

  it('makes no claim beyond the stated limits (I-7): none of the banned phrases, no "safe" or "secure"', () => {
    const mine = Object.entries(COPY).filter(([id]) => id.startsWith('tx.preset.') || id.startsWith('tx.dry.'));
    expect(mine.length).toBeGreaterThan(10);
    for (const [id, text] of mine) expect(text.toLowerCase(), id).not.toMatch(/\bsafe|secure|guarantee|private\b/);
  });

  it('fills the preview summary with real numbers', () => {
    expect(t('tx.dry.summary', { r: 7, n: 8, s: 1, b: 16 })).toBe('7 of 8 sample questions would be answered, using 1 of 16 bits.');
  });
});
