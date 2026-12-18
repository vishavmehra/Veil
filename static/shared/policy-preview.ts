// What the policy form can do before it saves (roadmap §2.2 #4): fill itself from a preset, and show how the gate would
// treat the pack's sample questions under the draft. No React and no Forge, so tests drive it directly.
//
// Both read question text and the schema only. No file is read and nothing goes through `invoke` (I-1, I-2): the dry run
// is core's `dryRun`, which calls the gate's own `decide`. Saving is the form's existing `gate.setPolicy` call.
import { applyPreset, dryRun, overridesAfterSave, SCHEMAS, withOverrides } from '@veil/core';
import type { DryRunResult, PolicyPreset, PresetId, Schema } from '@veil/core';
// Named imports, so the bundler keeps each pack's questions and leaves its causes out of the first download.
import { probes as demoProbes, schema as demoSchema } from '../../packs/demo.pack.json';
import { probes as freshdeskProbes, schema as freshdeskSchema } from '../../packs/freshdesk.pack.json';
import { probes as servicenowProbes, schema as servicenowSchema } from '../../packs/servicenow.pack.json';
import { probes as zendeskProbes, schema as zendeskSchema } from '../../packs/zendesk.pack.json';
import { t } from './copy';
import type { CopyId } from './copy';
import type { PolicyValue } from './PolicyForm';

const PRESET_COPY = {
  'pl.strict': { title: 'tx.preset.strict', note: 'tx.preset.strict.note' },
  'pl.default': { title: 'tx.preset.default', note: 'tx.preset.default.note' },
  'pl.wide': { title: 'tx.preset.wide', note: 'tx.preset.wide.note' },
} as const satisfies Record<PresetId, { title: CopyId; note: CopyId }>;

/** The preset's name and what it does. The budget in the note is the preset's own number, never typed twice. */
export const presetTitle = (id: PresetId): string => t(PRESET_COPY[id].title);
export const presetNote = (p: PolicyPreset): string => t(PRESET_COPY[p.id].note, { b: p.budgetBits });

// A pack names its schema `sch.har/1`; the schema table and probe envelopes use `har/1` (DOC-GAP, as `src/agent/pack.ts`).
// The demo pack is written for request logs, and each support desk has a pack of its own for its ticket exports.
const idOf = (schema: string): string => schema.replace(/^sch\./, '');
const questionsOf = (probes: readonly { id: string; text: string }[]): { id: string; text: string }[] =>
  probes.map(({ id, text }) => ({ id, text }));
const QUESTIONS: Readonly<Record<string, readonly { id: string; text: string }[]>> = {
  [idOf(demoSchema)]: questionsOf(demoProbes),
  [idOf(zendeskSchema)]: questionsOf(zendeskProbes),
  [idOf(freshdeskSchema)]: questionsOf(freshdeskProbes),
  [idOf(servicenowSchema)]: questionsOf(servicenowProbes),
};

const schemaOf = (id: string): Schema | undefined => (Object.hasOwn(SCHEMAS, id) ? SCHEMAS[id] : undefined);

/**
 * The sample questions that were written for a kind of file. A question written for another kind would only be refused
 * as not fitting it, which says nothing about the policy, so those are not offered.
 */
export function sampleQuestions(schemaId: string): { id: string; text: string }[] {
  return Object.hasOwn(QUESTIONS, schemaId) ? [...(QUESTIONS[schemaId] ?? [])] : [];
}

/** The form after a preset is picked: its budget and its raises, on top of what is already saved (never under it). */
export function pickPreset(preset: PolicyPreset, draft: PolicyValue, saved: PolicyValue | undefined): PolicyValue {
  const base = schemaOf(draft.schemaId);
  if (base === undefined) return { ...draft, budgetBits: preset.budgetBits };
  return { ...draft, ...applyPreset(preset, base, saved?.overrides ?? {}) };
}

/** What will be in force once `draft` is saved over `saved`: the server merges label changes (SEC-01), it does not replace them. */
export function afterSave(draft: PolicyValue, saved: PolicyValue | undefined): PolicyValue {
  const base = schemaOf(draft.schemaId);
  if (base === undefined) return draft;
  return { ...draft, overrides: overridesAfterSave(base, saved?.overrides ?? {}, draft.overrides) };
}

/** The sample questions run under the draft, or `undefined` when there are none for this kind of file. */
export function previewPolicy(draft: PolicyValue, saved: PolicyValue | undefined): DryRunResult | undefined {
  const base = schemaOf(draft.schemaId);
  const questions = sampleQuestions(draft.schemaId);
  if (base === undefined || questions.length === 0) return undefined;
  return dryRun(questions, withOverrides(base, afterSave(draft, saved).overrides), draft.budgetBits);
}
