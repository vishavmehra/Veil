// Presets and the dry run against the real backend (roadmap §2.2 #4): applying a preset is an ordinary `gate.setPolicy`
// call, so SEC-01 still decides who may do what; and the dry run says what the real gate then decides, rule for rule.
import { describe, expect, it } from 'vitest';
import {
  applyPreset,
  dryRun,
  HAR_SCHEMA,
  overridesAfterSave,
  POLICY_PRESETS,
  validatePack,
  withOverrides,
  type GateDecision,
} from '@veil/core';
import demoJson from '../../packs/demo.pack.json';
import { ask, call, makeSite, pair, SCOPE, type Site } from './harness';

const packed = validatePack(demoJson);
if (!packed.ok) throw new Error('demo pack invalid');
const QUESTIONS = packed.pack.probes.map((p) => ({ id: p.id, text: p.text }));
const COOKIE = QUESTIONS.find((q) => q.id === 'pb.cookie-unchanged')?.text ?? '';
const preset = (id: string) => {
  const p = POLICY_PRESETS.find((x) => x.id === id);
  if (p === undefined) throw new Error(`no preset ${id}`);
  return p;
};

/** What the owner's form sends when a preset is applied over `saved` and then saved. */
const request = (id: string, saved: Record<string, 'public' | 'secret' | 'sealed'> = {}) => {
  const next = applyPreset(preset(id), HAR_SCHEMA, saved);
  return { scope: SCOPE, schemaId: 'har/1', budgetBits: next.budgetBits, labelOverrides: next.overrides };
};

async function paired(): Promise<{ a: Site; b: Site; orgA: string }> {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA } = await pair(a, b);
  return { a, b, orgA };
}

describe('saving a preset goes through gate.setPolicy (SEC-01 still applies)', () => {
  it('Standard and Strict need no administrator; Wide does, because it raises the budget', async () => {
    const { a } = await paired();
    a.platform.jira.admin = false;
    await expect(call(a, 'gate.setPolicy', request('pl.default'))).resolves.toEqual({ ok: true });
    await expect(call(a, 'gate.setPolicy', request('pl.strict'))).resolves.toEqual({ ok: true });
    const stored = await call(a, 'gate.getPolicy', { scope: SCOPE });
    expect(stored.budgetBits).toBe(preset('pl.strict').budgetBits);
    expect(Object.values(stored.labelOverrides).every((l) => l === 'sealed')).toBe(true);
    await expect(call(a, 'gate.setPolicy', request('pl.wide', stored.labelOverrides))).rejects.toThrow(/administrator/);
    a.platform.jira.admin = true;
    await expect(call(a, 'gate.setPolicy', request('pl.wide', stored.labelOverrides))).resolves.toEqual({ ok: true });
  });

  it('a preset applied over a saved Strict keeps its seals, in the form and on the server', async () => {
    const { a } = await paired();
    await call(a, 'gate.setPolicy', request('pl.strict'));
    const sealed = (await call(a, 'gate.getPolicy', { scope: SCOPE })).labelOverrides;
    expect(Object.keys(sealed).length).toBeGreaterThan(0);

    await call(a, 'gate.setPolicy', request('pl.default', sealed)); // Standard raises the budget from 0: administrator, as here
    const after = await call(a, 'gate.getPolicy', { scope: SCOPE });
    expect(after.budgetBits).toBe(preset('pl.default').budgetBits);
    expect(after.labelOverrides).toEqual(sealed);

    // And a form that did not know about the saved seals would still end up with them: the preview mirrors that.
    expect(overridesAfterSave(HAR_SCHEMA, sealed, {})).toEqual(sealed);
  });

  it('a non-administrator cannot use a preset to loosen a saved label', async () => {
    const { a } = await paired();
    await call(a, 'gate.setPolicy', request('pl.strict'));
    a.platform.jira.admin = false;
    await expect(
      call(a, 'gate.setPolicy', {
        scope: SCOPE,
        schemaId: 'har/1',
        budgetBits: 0,
        labelOverrides: { 'header.cookie': 'secret' },
      }),
    ).rejects.toThrow(/administrator/);
  });
});

describe('the dry run says what the real gate then decides', () => {
  /** Ask every question in order at a site whose policy is `labelOverrides` and `budgetBits`; return what the gate decided. */
  async function realDecisions(
    questions: readonly { id: string; text: string }[],
    budgetBits: number,
    overrides: Record<string, 'public' | 'secret' | 'sealed'>,
  ): Promise<GateDecision[]> {
    const { a, b, orgA } = await paired();
    await call(a, 'gate.setPolicy', { scope: SCOPE, schemaId: 'har/1', budgetBits, labelOverrides: overrides });
    const ids: string[] = [];
    for (const q of questions) ids.push(await ask(b, orgA, q.text));
    const inbox = await call(a, 'probe.inbox', { scope: SCOPE });
    return ids.map((id) => {
      const item = inbox.find((i) => i.probe.id === id);
      if (item === undefined) throw new Error('probe not in the inbox');
      return item.decision;
    });
  }

  it.each(POLICY_PRESETS.map((p) => [p.id, p] as const))('under %s, for every sample question', async (_id, p) => {
    const draft = applyPreset(p, HAR_SCHEMA, {});
    const schema = withOverrides(HAR_SCHEMA, overridesAfterSave(HAR_SCHEMA, {}, draft.overrides));
    const predicted = dryRun(QUESTIONS, schema, draft.budgetBits).rows.map((r) => r.decision);
    expect(await realDecisions(QUESTIONS, draft.budgetBits, draft.overrides)).toEqual(predicted);
  });

  it('when a budget runs out part-way through, including the rule and the detail', async () => {
    const questions = [
      { id: 'one', text: COOKIE },
      { id: 'two', text: COOKIE },
      { id: 'three', text: QUESTIONS[0]?.text ?? '' },
    ];
    const predicted = dryRun(questions, HAR_SCHEMA, 1).rows.map((r) => r.decision);
    expect(predicted.map((d) => (d.kind === 'release' ? 'release' : d.rule))).toEqual([
      'release',
      'budget-exceeded',
      'release',
    ]);
    expect(await realDecisions(questions, 1, {})).toEqual(predicted);
  });
});
