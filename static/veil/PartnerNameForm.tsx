// A display name for one paired site (`partner.setName`, owner approved 2026-12-19 14:00 IST). The name is a label that this
// site's administrator types: Veil does not check it, nothing is sent to the partner and nothing signed carries it, so the
// hint under the field says so (I-7). The fingerprint stays on the row, because that is what identifies a partner.
import { PARTNER_NAME_MAX_CHARS } from '@veil/core';
import type { OrgId, PartnerSummary } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import type { Invoke } from '../shared/bridge';
import { tPage } from '../shared/copy';
import type { PageCopyId } from '../shared/copy';
import { rememberPartner } from '../shared/store';
import { Button, ErrorNote, Field } from '../shared/ui';

/** Saves the name on the backend, then remembers it in this browser so every other screen shows it on its next draw. */
export async function savePartnerName(invoke: Invoke, partner: OrgId, name: string): Promise<PartnerSummary> {
  const row = await invoke('partner.setName', { partner, name });
  rememberPartner({ id: row.id, name: row.name, state: row.state });
  return row;
}

export function PartnerNameForm(props: { partner: OrgId; name: string; onSaved?: (row: PartnerSummary) => void }) {
  const [draft, setDraft] = useState(props.name);
  const [stored, setStored] = useState(props.name); // what the backend holds, so an unchanged name cannot be saved again
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<PageCopyId | undefined>(undefined);
  const hint = `vl-name-hint-${props.partner}`;

  async function save(): Promise<void> {
    setSaving(true);
    setError(undefined);
    setNote(undefined);
    try {
      const row = await savePartnerName(forgeInvoke, props.partner, draft);
      setDraft(row.name); // the backend trims; show what it kept
      setStored(row.name);
      setNote(row.name === '' ? 'tx.pair.name.cleared' : 'tx.pair.name.saved');
      props.onSaved?.(row);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault(); // Enter saves, as the button does; the page never navigates
        if (!saving && draft !== stored) void save();
      }}
    >
      <div className="vl-row">
        <Field label={tPage('tx.pair.name.label')}>
          <input
            type="text"
            value={draft}
            maxLength={PARTNER_NAME_MAX_CHARS}
            autoComplete="off"
            aria-describedby={hint}
            onChange={(e) => {
              setDraft(e.target.value);
              setNote(undefined);
            }}
          />
        </Field>
        <Button type="submit" isDisabled={saving || draft === stored}>
          {tPage('tx.pair.name.save')}
        </Button>
      </div>
      <p id={hint} className="vl-muted">
        {tPage('tx.pair.name.hint')}
      </p>
      {error === undefined ? null : <ErrorNote message={error} />}
      {note === undefined ? null : <p role="status" className="vl-muted">{tPage(note)}</p>}
    </form>
  );
}
