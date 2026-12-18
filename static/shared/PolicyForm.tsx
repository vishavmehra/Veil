// The ticket policy: which kind of file, how many bits of Secret-derived release, and the owner's label changes (D-28).
// Labels are static: this only edits what `gate.setPolicy` will store; nothing here reads a file. Raising the budget or
// lowering a label changes the guarantee, so each needs a second click (design-doc §19.2). The server merges label changes
// (SEC-01), so a saved one is lowered by resetting it, never by leaving it out: see `policy-overrides.ts` (B-13).
import { DEFAULT_TICKET_BUDGET_BITS, lookupField, MAX_TICKET_BUDGET_BITS, SCHEMAS, TRACKER_SCHEMA_IDS } from '@veil/core';
import type { Label, PresetId } from '@veil/core';
import { useState } from 'react';
import { t } from './copy';
import type { CopyId } from './copy';
import { afterSave, pickPreset } from './policy-preview';
import { belowDefault, dropDefaults, loweringsOf, overrideRows, rowAfterButton } from './policy-overrides';
import type { RowAction } from './policy-overrides';
import { Heading } from './outline';
import { DryRunPreview, PresetPicker } from './PolicyPresets';
import { Button, ErrorNote, Field } from './ui';

export interface PolicyValue {
  schemaId: string;
  budgetBits: number;
  overrides: Record<string, Label>;
}

export const DEFAULT_POLICY: PolicyValue = { schemaId: 'har/1', budgetBits: DEFAULT_TICKET_BUDGET_BITS, overrides: {} };

const LABELS: readonly Label[] = ['public', 'secret', 'sealed'];

const BUTTON_TEXT = {
  remove: 'tx.set.override.remove',
  undo: 'tx.set.override.undo',
  reset: 'tx.set.override.reset',
} as const satisfies Record<RowAction, CopyId>;

/** The policy as the form holds it: overrides at a field's own label are not overrides. */
const withoutDefaults = (policy: PolicyValue): PolicyValue => ({
  ...policy,
  overrides: dropDefaults(Object.hasOwn(SCHEMAS, policy.schemaId) ? SCHEMAS[policy.schemaId] : undefined, policy.overrides),
});

/** The schema ids the picker lists: the given ones, else the file formats; the current one is always there. */
function offered(given: readonly string[] | undefined, current: string): readonly string[] {
  const ids = given ?? Object.keys(SCHEMAS).filter((id) => !TRACKER_SCHEMA_IDS.includes(id));
  return ids.includes(current) ? ids : [...ids, current];
}

export function PolicyForm(props: {
  initial?: PolicyValue;
  saveLabel: string;
  onSave: (value: PolicyValue) => Promise<void>;
  /** Called whenever the form changes, for a parent that needs the current schema (the portal re-reads the file). */
  onChange?: (value: PolicyValue) => void;
  /** The schemas to offer. Default: the file formats. The Agent Gate offers its issue schema (P2). */
  schemaIds?: readonly string[];
}) {
  // An override at the field's own label changes nothing, so a policy read back after a reset starts without it.
  const start = props.initial === undefined ? undefined : withoutDefaults(props.initial);
  const [value, setValue] = useState<PolicyValue>(start ?? DEFAULT_POLICY);
  // What the server holds once a save has gone through. It merges label changes, so a preset or a preview starts from it.
  const [saved, setSaved] = useState<PolicyValue | undefined>(start);
  const [applied, setApplied] = useState<PresetId | undefined>(undefined);
  const [draftField, setDraftField] = useState('');
  const [draftLabel, setDraftLabel] = useState<Label>('secret');
  const [confirming, setConfirming] = useState(false);
  const [fieldError, setFieldError] = useState<{ kind: 'unknown' } | { kind: 'below'; field: string; label: Label } | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const base = Object.hasOwn(SCHEMAS, value.schemaId) ? SCHEMAS[value.schemaId] : undefined;
  const update = (next: PolicyValue): void => {
    setValue(next);
    setConfirming(false);
    setMessage(undefined);
    setApplied(undefined);
    props.onChange?.(next);
  };

  // Lowering is measured against what the server holds. A label below the schema's own cannot be added (see `addOverride`).
  const lowerings = loweringsOf(value.overrides, saved?.overrides ?? {});
  const rows = overrideRows(value.overrides, saved?.overrides ?? {}, base);
  // Raising is measured against what is in force: the saved budget when the form was filled from one, else the default.
  const raisesBudget = value.budgetBits > (props.initial?.budgetBits ?? DEFAULT_TICKET_BUDGET_BITS);
  const needsSecondClick = lowerings.length > 0 || raisesBudget;

  const addOverride = (): void => {
    const name = draftField.trim().toLowerCase();
    if (base === undefined || lookupField(base, name) === undefined) {
      setFieldError({ kind: 'unknown' });
      return;
    }
    const floor = belowDefault(base, name, draftLabel);
    if (floor !== undefined) {
      setFieldError({ kind: 'below', field: name, label: floor });
      return;
    }
    setFieldError(undefined);
    setDraftField('');
    update({ ...value, overrides: { ...value.overrides, [name]: draftLabel } });
  };

  const save = async (): Promise<void> => {
    if (needsSecondClick && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await props.onSave(value);
      // What the server now holds: its merge of the two, without the entries that sit at a field's own label.
      const now = withoutDefaults(afterSave(value, saved));
      setSaved(now);
      setValue((v) => ({ ...v, overrides: now.overrides }));
      props.onChange?.({ ...value, overrides: now.overrides });
      setMessage(t('tx.set.saved'));
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Field label={t('tx.portal.policy.schema')}>
        <select value={value.schemaId} onChange={(e) => { update({ ...value, schemaId: e.target.value }); }}>
          {offered(props.schemaIds, value.schemaId).map((id) => (
            <option key={id} value={id}>{id}</option>
          ))}
        </select>
      </Field>
      <PresetPicker
        applied={applied}
        onPick={(preset) => {
          update(pickPreset(preset, value, saved));
          setApplied(preset.id); // after `update`, which clears it for any other change
        }}
      />
      <Field label={t('tx.portal.policy.budget')}>
        <input
          type="number"
          min={0}
          max={MAX_TICKET_BUDGET_BITS}
          step={1}
          value={value.budgetBits}
          onChange={(e) => { update({ ...value, budgetBits: Math.max(0, Math.min(MAX_TICKET_BUDGET_BITS, Math.floor(Number(e.target.value) || 0))) }); }}
        />
      </Field>
      <p className="vl-muted">{t('tx.portal.policy', { b: value.budgetBits })}</p>

      <Heading look="sub">{t('tx.set.overrides')}</Heading>
      <p className="vl-muted">{t('tx.set.overrides.note')}</p>
      <ul className="vl-list">
        {rows.map((row) => (
          <li key={row.field} className="vl-row">
            <code className="vl-mono">{row.field}</code> → {t(`tx.label.${row.label}`)}
            <Button
              appearance="subtle"
              aria-label={`${t(BUTTON_TEXT[row.action])}: ${row.field}`}
              onClick={() => {
                update({ ...value, overrides: rowAfterButton(row.action, value.overrides, saved?.overrides ?? {}, base, row.field) });
              }}
            >
              {t(BUTTON_TEXT[row.action])}
            </Button>
          </li>
        ))}
      </ul>
      <div className="vl-row">
        <Field label={t('tx.set.override.field')}>
          <input
            type="text"
            list="vl-policy-fields"
            value={draftField}
            aria-invalid={fieldError !== undefined}
            aria-describedby={fieldError !== undefined ? 'vl-policy-field-error' : undefined}
            onChange={(e) => { setDraftField(e.target.value); setFieldError(undefined); }}
          />
        </Field>
        <datalist id="vl-policy-fields">
          {(base?.fields ?? []).filter((f) => !f.name.endsWith('*')).map((f) => (
            <option key={f.name} value={f.name} />
          ))}
        </datalist>
        <Field label={t('tx.set.override.label')}>
          <select value={draftLabel} onChange={(e) => { setDraftLabel(e.target.value as Label); }}>
            {LABELS.map((l) => (
              <option key={l} value={l}>{t(`tx.label.${l}`)}</option>
            ))}
          </select>
        </Field>
        <Button onClick={addOverride}>{t('tx.set.override.add')}</Button>
      </div>
      {fieldError === undefined ? null : (
        <p role="alert" id="vl-policy-field-error" className="vl-error">
          {fieldError.kind === 'unknown'
            ? t('rf.unknown-field')
            : t('tx.set.override.below', { field: fieldError.field, label: t(`tx.label.${fieldError.label}`) })}
        </p>
      )}

      <DryRunPreview value={value} saved={saved} />

      {confirming ? (
        <div role="alert" className="vl-refusal">
          {lowerings.map((l) => (
            <p key={l.field}>{t('tx.set.override.lower', { field: l.field, from: t(`tx.label.${l.from}`), to: t(`tx.label.${l.to}`) })}</p>
          ))}
          {raisesBudget ? <p>{t('tx.set.budget.raise')}</p> : null}
        </div>
      ) : null}
      <div className="vl-row">
        <Button appearance="primary" isDisabled={busy} onClick={() => { void save(); }}>
          {confirming ? (lowerings.length > 0 ? t('tx.set.confirm.lower') : t('tx.set.confirm.budget')) : props.saveLabel}
        </Button>
        {message === undefined ? null : <span role="status">{message}</span>}
      </div>
      {error === undefined ? null : <ErrorNote message={error} />}
    </div>
  );
}
