// Dry run (roadmap §2.2 #4): sample questions through the gate's own `decide`, against a draft policy, before it is saved.
// Question text and schema only (I-2): the function has no parameter a record could arrive through. Charges are counted
// the way the ledger counts them, one after another, from an unspent budget.
import { describe, expect, it } from 'vitest';
import demoJson from '../../packs/demo.pack.json';
import { validatePack } from '../../packages/core/src/agent/packs';
import { DEFAULT_RELATIONSHIP_BUDGET_BITS, DEFAULT_TICKET_BUDGET_BITS, MAX_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import { decide } from '../../packages/core/src/gate/decide';
import { dryRun, type DryRunRow } from '../../packages/core/src/gate/dry-run';
import { POLICY_PRESETS, presetOverrides } from '../../packages/core/src/gate/presets';
import { withOverrides } from '../../packages/core/src/gate/schema';
import { HAR_SCHEMA, LINES_SCHEMA } from '../../packages/core/src/schemas';

const packed = validatePack(demoJson);
if (!packed.ok) throw new Error('demo pack invalid');
const PACK = packed.pack;
const QUESTIONS = PACK.probes.map((p) => ({ id: p.id, text: p.text }));
const COOKIE = 'pb.cookie-unchanged'; // the pack's one Secret-touching question, 1 bit
const row = (rows: readonly DryRunRow[], id: string): DryRunRow => {
  const r = rows.find((x) => x.id === id);
  if (r === undefined) throw new Error(`no row ${id}`);
  return r;
};

describe('dryRun', () => {
  it('has no parameter for file data: questions, a schema and a budget, nothing else', () => {
    expect(dryRun.length).toBe(3);
  });

  it('answers every Public question for free and prices the Secret one as the pack says, on the standard policy', () => {
    const res = dryRun(QUESTIONS, HAR_SCHEMA, DEFAULT_TICKET_BUDGET_BITS);
    for (const p of PACK.probes) {
      expect(row(res.rows, p.id).decision, p.id).toEqual({ kind: 'release', costBits: p.costBits });
    }
    expect(res.releasedCount).toBe(QUESTIONS.length);
    expect(res.spentBits).toBe(1);
    expect(res.budgetBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
  });

  it('gives the decision `decide` gives, question by question, from a fresh account', () => {
    for (const q of QUESTIONS) {
      const probe = { id: q.id, text: q.text, schemaId: HAR_SCHEMA.id, sender: 'x', sig: '' };
      const acct = (scope: string, budgetBits: number) => ({ partner: 'x', scope, budgetBits, spentBits: 0, entries: [] });
      const direct = decide(
        probe,
        HAR_SCHEMA,
        { ticket: acct('ticket:t', 16), relationship: acct('relationship', DEFAULT_RELATIONSHIP_BUDGET_BITS) },
        () => true,
      );
      expect(row(dryRun([q], HAR_SCHEMA, 16).rows, q.id).decision).toEqual(direct);
    }
  });

  it('refuses the Secret question as a Sealed dependency once Strict has sealed the cookie, and says which rule', () => {
    const strict = POLICY_PRESETS.find((p) => p.id === 'pl.strict');
    if (strict === undefined) throw new Error('no strict preset');
    const schema = withOverrides(HAR_SCHEMA, presetOverrides(strict, HAR_SCHEMA));
    const res = dryRun(QUESTIONS, schema, strict.budgetBits);
    expect(row(res.rows, COOKIE).decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    expect(res.releasedCount).toBe(QUESTIONS.length - 1);
    expect(res.spentBits).toBe(0);
  });

  it('refuses a Secret question as over budget when the budget is zero, but still answers every Public one', () => {
    const res = dryRun(QUESTIONS, HAR_SCHEMA, 0);
    expect(row(res.rows, COOKIE).decision).toMatchObject({ kind: 'refuse', rule: 'budget-exceeded' });
    expect(res.releasedCount).toBe(QUESTIONS.length - 1);
  });

  it('charges one question after another, so a budget that runs out stops the later ones', () => {
    const twice = [
      { id: 'a', text: PACK.probes.find((p) => p.id === COOKIE)?.text ?? '' },
      { id: 'b', text: PACK.probes.find((p) => p.id === COOKIE)?.text ?? '' },
      { id: 'c', text: PACK.probes.find((p) => p.id === 'pb.count-401')?.text ?? '' },
    ];
    const res = dryRun(twice, HAR_SCHEMA, 1);
    expect(res.rows.map((r) => r.decision.kind)).toEqual(['release', 'refuse', 'release']);
    expect(row(res.rows, 'b').decision).toMatchObject({ rule: 'budget-exceeded' });
    expect(res.rows.map((r) => r.spentAfter)).toEqual([1, 1, 1]);
    expect(res.spentBits).toBe(1);
  });

  it('a refusal costs nothing and spends nothing', () => {
    const res = dryRun([{ id: 'x', text: 'from requests return header("authorization")' }], HAR_SCHEMA, 16);
    expect(res.rows[0]?.decision).toMatchObject({ kind: 'refuse', rule: 'no-output-shape' });
    expect(res.spentBits).toBe(0);
  });

  it('turns text that is not a question into a parse refusal instead of throwing', () => {
    const res = dryRun([{ id: 'x', text: 'what is the weather' }], HAR_SCHEMA, 16);
    expect(res.rows[0]?.decision).toMatchObject({ kind: 'refuse', rule: 'parse-error' });
  });

  it('gives the pack questions a refusal, not a crash, on a schema they were not written for', () => {
    const res = dryRun(QUESTIONS, LINES_SCHEMA, DEFAULT_TICKET_BUDGET_BITS);
    expect(res.rows).toHaveLength(QUESTIONS.length);
    expect(res.rows.every((r) => r.decision.kind === 'refuse')).toBe(true);
  });

  it('keeps the order it was given and returns nothing for no questions', () => {
    expect(dryRun(QUESTIONS, HAR_SCHEMA, 16).rows.map((r) => r.id)).toEqual(QUESTIONS.map((q) => q.id));
    expect(dryRun([], HAR_SCHEMA, 16)).toEqual({ rows: [], releasedCount: 0, spentBits: 0, budgetBits: 16 });
  });

  it.each(POLICY_PRESETS.map((p) => [p.id, p] as const))('runs every pack question under %s without throwing', (_id, preset) => {
    const schema = withOverrides(HAR_SCHEMA, presetOverrides(preset, HAR_SCHEMA));
    const res = dryRun(QUESTIONS, schema, preset.budgetBits);
    expect(res.spentBits).toBeLessThanOrEqual(Math.min(preset.budgetBits, MAX_TICKET_BUDGET_BITS));
  });
});
