// Policy presets (roadmap §2.2 #4, content.md `pl.*`): named starting points for the data owner's policy form.
// Data and two pure functions, no I/O. A preset picks a budget from the numbers config.ts already holds and raises
// labels; it never lowers one, so `gate.setPolicy` takes it from anyone unless it raises the budget (SEC-01, D-52).
// A preset fills the form. Saving still goes through `gate.setPolicy`, with the same second click and the same checks.
import { DEFAULT_TICKET_BUDGET_BITS, MAX_TICKET_BUDGET_BITS, SEALED_BUDGET_BITS } from '../config';
import type { Label, Schema } from '../types/labels';
import { rank } from './labels';
import { lookupField } from './schema';

export type PresetId = 'pl.strict' | 'pl.default' | 'pl.wide';

export interface PolicyPreset {
  id: PresetId;
  /** A number config.ts holds: the Sealed budget (none), the default, or the ticket maximum. */
  budgetBits: number;
  /** Every field the schema labels Secret is treated as Sealed, so no answer can depend on one. */
  sealSecret: boolean;
}

/** From the tightest to the widest. Wording lives in `static/shared/copy.ts`, keyed by id. */
export const POLICY_PRESETS: readonly PolicyPreset[] = [
  { id: 'pl.strict', budgetBits: SEALED_BUDGET_BITS, sealSecret: true },
  { id: 'pl.default', budgetBits: DEFAULT_TICKET_BUDGET_BITS, sealSecret: false },
  { id: 'pl.wide', budgetBits: MAX_TICKET_BUDGET_BITS, sealSecret: false },
];

type Overrides = Readonly<Record<string, Label>>;

/** The entries `gate.setPolicy` would accept over this schema: a known field, labelled at least as high as its default. */
function onlyRaises(schema: Schema, overrides: Overrides): Record<string, Label> {
  return Object.fromEntries(
    Object.entries(overrides).filter(([name, label]) => {
      const spec = lookupField(schema, name);
      return spec !== undefined && rank(label) >= rank(spec.label);
    }),
  );
}

/** The label changes a preset asks for on one schema. Always raises, and always for fields the schema has. */
export function presetOverrides(preset: PolicyPreset, schema: Schema): Record<string, Label> {
  if (!preset.sealSecret) return {};
  return Object.fromEntries(schema.fields.filter((f) => f.label === 'secret').map((f) => [f.name, 'sealed' as const]));
}

/**
 * The overrides that stay in force after a save (`gate.setPolicy` merges, SEC-01): earlier ones that are still raises
 * over this schema are kept, and the form's own raises win a clash. Entries the server would reject are left out, so a
 * preview never shows a loosening the save would refuse.
 */
export function overridesAfterSave(schema: Schema, saved: Overrides, draft: Overrides): Record<string, Label> {
  return { ...onlyRaises(schema, saved), ...onlyRaises(schema, draft) };
}

/**
 * The form after a preset is applied to one schema: the preset's budget, and its raises on top of what is saved.
 * A saved override is never dropped or lowered here, because the server would keep it anyway.
 */
export function applyPreset(
  preset: PolicyPreset,
  schema: Schema,
  saved: Overrides,
): { budgetBits: number; overrides: Record<string, Label> } {
  const overrides = onlyRaises(schema, saved);
  for (const [name, label] of Object.entries(presetOverrides(preset, schema))) {
    const was = overrides[name];
    if (was === undefined || rank(label) > rank(was)) overrides[name] = label;
  }
  return { budgetBits: preset.budgetBits, overrides };
}
