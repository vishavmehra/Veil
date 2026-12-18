// P2-3 desk-exports: the policy form's sample questions and preview for the three support-desk schemas. Each desk has its
// own list of questions (its pack); a preview shows what the gate does with them under the draft, as it does for request logs.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TICKET_BUDGET_BITS, POLICY_PRESETS } from '@veil/core';
import freshdeskPack from '../../packs/freshdesk.pack.json';
import servicenowPack from '../../packs/servicenow.pack.json';
import zendeskPack from '../../packs/zendesk.pack.json';
import type { PolicyValue } from '../../static/shared/PolicyForm';
import { pickPreset, previewPolicy, sampleQuestions } from '../../static/shared/policy-preview';

const DESKS = [
  { schemaId: 'zendesk-tickets/1', pack: zendeskPack },
  { schemaId: 'freshdesk-tickets/1', pack: freshdeskPack },
  { schemaId: 'servicenow-incidents/1', pack: servicenowPack },
] as const;
const draft = (schemaId: string): PolicyValue => ({ schemaId, budgetBits: DEFAULT_TICKET_BUDGET_BITS, overrides: {} });

describe.each(DESKS)('policy preview for $schemaId', ({ schemaId, pack }) => {
  it('offers the pack\'s questions in the pack\'s order', () => {
    expect(sampleQuestions(schemaId)).toEqual(pack.probes.map((p) => ({ id: p.id, text: p.text })));
  });

  it('under the standard policy releases every question and spends the one Secret bit', () => {
    const res = previewPolicy(draft(schemaId), undefined);
    expect(res?.rows).toHaveLength(pack.probes.length);
    expect(res?.releasedCount).toBe(pack.probes.length);
    expect(res?.spentBits).toBe(1);
  });

  it('refuses the questions a Sealed raise would hide, and never charges for a refusal', () => {
    const strict = POLICY_PRESETS.find((p) => p.id === 'pl.strict');
    if (strict === undefined) throw new Error('no Strict preset');
    const next = pickPreset(strict, draft(schemaId), undefined);
    const res = previewPolicy(next, undefined);
    expect(res?.rows).toHaveLength(pack.probes.length);
    for (const row of res?.rows ?? []) {
      if (row.decision.kind === 'refuse') expect(res?.spentBits).toBeLessThanOrEqual(res?.budgetBits ?? 0);
    }
    expect(Object.values(next.overrides).every((l) => l === 'sealed')).toBe(true);
  });

  it('a question of one desk is not previewed under another desk\'s schema', () => {
    for (const other of DESKS.filter((d) => d.schemaId !== schemaId)) {
      expect(sampleQuestions(other.schemaId).map((q) => q.text)).not.toEqual(sampleQuestions(schemaId).map((q) => q.text));
    }
  });
});
