// The policy form's label changes, as the server will treat them (B-13). `gate.setPolicy` merges overrides (SEC-01): a field
// left out of a save keeps its stored override, and a label below the schema's own is refused. So the form cannot "remove" a
// saved override by leaving it out. What it can do is name the field at a lower label, down to the schema's own, which is an
// administrator's action. No React and no I/O, so tests drive it. Nothing here reads a file.
import { lookupField, rank } from '@veil/core';
import type { Label, Schema } from '@veil/core';

export type Overrides = Readonly<Record<string, Label>>;

/**
 * What a row's button does. `remove`: the row was never saved, so only the form holds it. `undo`: a saved row has an
 * unsaved edit over it, and this goes back to what is saved. `reset`: the row is saved; this lowers it to the schema's
 * own label when the form is saved (an owner action, so the form asks twice).
 */
export type RowAction = 'remove' | 'undo' | 'reset';

export interface OverrideRow {
  field: string;
  label: Label;
  action: RowAction;
}

const baseOf = (schema: Schema | undefined, field: string): Label | undefined =>
  schema === undefined ? undefined : lookupField(schema, field)?.label;

/** The rows to draw, in the form's order. A saved row already at the schema's own label is not an override, so it is not drawn. */
export function overrideRows(draft: Overrides, saved: Overrides, schema: Schema | undefined): OverrideRow[] {
  return Object.entries(draft).flatMap(([field, label]): OverrideRow[] => {
    const was = saved[field];
    if (was === undefined) return [{ field, label, action: 'remove' }];
    if (was !== label) return [{ field, label, action: 'undo' }];
    return baseOf(schema, field) === label ? [] : [{ field, label, action: 'reset' }];
  });
}

/** The form's overrides after a row's button. */
export function rowAfterButton(
  action: RowAction,
  draft: Overrides,
  saved: Overrides,
  schema: Schema | undefined,
  field: string,
): Record<string, Label> {
  const restored = action === 'reset' ? baseOf(schema, field) : saved[field];
  if (restored === undefined) return Object.fromEntries(Object.entries(draft).filter(([f]) => f !== field));
  return { ...draft, [field]: restored };
}

/** Saved labels the draft lowers. These need the second click, and the server wants an administrator for them. */
export function loweringsOf(draft: Overrides, saved: Overrides): { field: string; from: Label; to: Label }[] {
  return Object.entries(draft).flatMap(([field, to]) => {
    const from = saved[field];
    return from !== undefined && rank(to) < rank(from) ? [{ field, from, to }] : [];
  });
}

/** The schema's own label when `label` is lower than it: `gate.setPolicy` refuses that ("an override can only raise a label"). */
export function belowDefault(schema: Schema, field: string, label: Label): Label | undefined {
  const base = baseOf(schema, field);
  return base !== undefined && rank(label) < rank(base) ? base : undefined;
}

/** Overrides without the ones at the field's own label: those change nothing, whether the server stores them or not. */
export function dropDefaults(schema: Schema | undefined, overrides: Overrides): Record<string, Label> {
  return Object.fromEntries(Object.entries(overrides).filter(([field, label]) => baseOf(schema, field) !== label));
}
