// Policy presets (roadmap §2.2 #4): named starting points for the owner's policy form. Data and two pure functions.
// The properties that matter: a preset only picks budgets that already are constants, it only ever raises labels (so
// `gate.setPolicy` takes it from anyone unless it raises the budget), and applying one never undoes what is saved.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TICKET_BUDGET_BITS,
  MAX_TICKET_BUDGET_BITS,
  SEALED_BUDGET_BITS,
} from '../../packages/core/src/config';
import { rank } from '../../packages/core/src/gate/labels';
import {
  applyPreset,
  overridesAfterSave,
  POLICY_PRESETS,
  presetOverrides,
} from '../../packages/core/src/gate/presets';
import { lookupField, withOverrides } from '../../packages/core/src/gate/schema';
import { HAR_SCHEMA, LINES_SCHEMA, SCHEMAS } from '../../packages/core/src/schemas';
import type { Label } from '../../packages/core/src/types/labels';

const byId = (id: string) => {
  const p = POLICY_PRESETS.find((x) => x.id === id);
  if (p === undefined) throw new Error(`no preset ${id}`);
  return p;
};
const SECRET_HAR = ['header.authorization', 'header.cookie', 'header.set-cookie', 'req_body', 'res_body'];

describe('the preset table', () => {
  it('has unique ids named pl.* (content.md §1) and starts with the standard one that changes nothing', () => {
    const ids = POLICY_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^pl\.[a-z-]+$/);
    expect(ids).toContain('pl.default');
    expect(byId('pl.default')).toMatchObject({ budgetBits: DEFAULT_TICKET_BUDGET_BITS, sealSecret: false });
  });

  it('picks budgets only from numbers config.ts already holds', () => {
    const allowed = new Set([SEALED_BUDGET_BITS, DEFAULT_TICKET_BUDGET_BITS, MAX_TICKET_BUDGET_BITS]);
    for (const p of POLICY_PRESETS) {
      expect(allowed.has(p.budgetBits), p.id).toBe(true);
      expect(p.budgetBits).toBeLessThanOrEqual(MAX_TICKET_BUDGET_BITS);
    }
  });

  it('is ordered from the tightest to the widest budget', () => {
    const budgets = POLICY_PRESETS.map((p) => p.budgetBits);
    expect(budgets).toEqual([...budgets].sort((a, b) => a - b));
  });
});

describe('presetOverrides', () => {
  it('Strict treats every Secret field of the HAR schema as Sealed, and nothing else', () => {
    const o = presetOverrides(byId('pl.strict'), HAR_SCHEMA);
    expect(Object.keys(o).sort()).toEqual([...SECRET_HAR].sort());
    expect(Object.values(o).every((l) => l === 'sealed')).toBe(true);
  });

  it('Strict on the line-log schema has nothing to seal, because that schema has no Secret field', () => {
    expect(presetOverrides(byId('pl.strict'), LINES_SCHEMA)).toEqual({});
  });

  it('Standard and Wide change no label', () => {
    for (const id of ['pl.default', 'pl.wide']) expect(presetOverrides(byId(id), HAR_SCHEMA)).toEqual({});
  });

  it.each(POLICY_PRESETS.map((p) => [p.id, p] as const))(
    '%s only raises, and only names fields the schema has, on every schema (the check gate.setPolicy makes)',
    (_id, preset) => {
      for (const schema of Object.values(SCHEMAS)) {
        for (const [name, label] of Object.entries(presetOverrides(preset, schema))) {
          const spec = lookupField(schema, name);
          expect(spec, `${schema.id} ${name}`).toBeDefined();
          expect(rank(label)).toBeGreaterThanOrEqual(rank(spec?.label ?? 'sealed'));
        }
      }
    },
  );

  it('makes every field it touches Sealed in the schema in force, so no Secret field is left after Strict', () => {
    const forced = withOverrides(HAR_SCHEMA, presetOverrides(byId('pl.strict'), HAR_SCHEMA));
    expect(forced.fields.filter((f) => f.label === 'secret')).toEqual([]);
  });
});

describe('applyPreset', () => {
  it('sets the preset budget and its overrides over an empty saved policy', () => {
    const strict = byId('pl.strict');
    const next = applyPreset(strict, HAR_SCHEMA, {});
    expect(next.budgetBits).toBe(strict.budgetBits);
    expect(next.overrides).toEqual(presetOverrides(strict, HAR_SCHEMA));
  });

  it('never drops or lowers a saved override (SEC-01 keeps it on the server, so the form must show it)', () => {
    const saved: Record<string, Label> = { status: 'secret', 'header.cookie': 'sealed' };
    const next = applyPreset(byId('pl.default'), HAR_SCHEMA, saved);
    expect(next.overrides).toEqual(saved);
    const strict = applyPreset(byId('pl.strict'), HAR_SCHEMA, saved);
    expect(strict.overrides['status']).toBe('secret');
    expect(strict.overrides['header.cookie']).toBe('sealed');
    expect(strict.overrides['req_body']).toBe('sealed');
  });

  it('keeps the higher label when the saved one and the preset disagree', () => {
    const next = applyPreset(byId('pl.strict'), HAR_SCHEMA, { 'header.cookie': 'sealed' });
    expect(next.overrides['header.cookie']).toBe('sealed');
    expect(Object.keys(next.overrides).length).toBe(SECRET_HAR.length);
  });

  it('leaves out a saved override that is no longer a raise over this schema, as the server does', () => {
    const next = applyPreset(byId('pl.default'), LINES_SCHEMA, { 'header.cookie': 'sealed', level: 'secret' });
    expect(next.overrides).toEqual({ level: 'secret' });
  });
});

describe('overridesAfterSave: what is in force once the form is saved (gate.setPolicy merges, SEC-01)', () => {
  it('keeps a saved override the form no longer lists', () => {
    expect(overridesAfterSave(HAR_SCHEMA, { status: 'secret' }, {})).toEqual({ status: 'secret' });
  });

  it('lets the form win a clash, and adds its own raises', () => {
    const after = overridesAfterSave(HAR_SCHEMA, { status: 'secret' }, { status: 'sealed', method: 'secret' });
    expect(after).toEqual({ status: 'sealed', method: 'secret' });
  });

  it('drops a form entry the server would reject: an unknown field, or a label below the default', () => {
    const after = overridesAfterSave(HAR_SCHEMA, {}, { nope: 'secret', 'header.cookie': 'public', status: 'secret' });
    expect(after).toEqual({ status: 'secret' });
  });
});
