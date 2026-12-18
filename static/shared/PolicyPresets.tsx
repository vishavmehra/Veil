// The two helpers on the policy form (roadmap §2.2 #4): pick a preset, and preview how the gate treats sample questions
// under the draft before it is saved. Both are read-only for the owner's data: they use question text and labels, never
// a file, and send nothing (I-1, I-2). Saving stays the form's own `gate.setPolicy` call, with its second clicks.
import Lozenge from '@atlaskit/lozenge';
import { POLICY_PRESETS } from '@veil/core';
import type { PolicyPreset, PresetId } from '@veil/core';
import { useState } from 'react';
import { t } from './copy';
import { Heading } from './outline';
import { presetNote, presetTitle, previewPolicy } from './policy-preview';
import type { PolicyValue } from './PolicyForm';
import { Button, CostLozenge, Muted, RefusalNote } from './ui';

/** One button per preset. Picking one only changes the form; `applied` names the last one picked, until the form changes again. */
export function PresetPicker(props: { applied: PresetId | undefined; onPick: (preset: PolicyPreset) => void }) {
  return (
    <div role="group" aria-labelledby="vl-preset-h">
      <Heading id="vl-preset-h" look="sub">{t('tx.preset.title')}</Heading>
      <p className="vl-muted">{t('tx.preset.note')}</p>
      <ul className="vl-list">
        {POLICY_PRESETS.map((p) => (
          <li key={p.id} className="vl-preset">
            <Button onClick={() => { props.onPick(p); }}>{presetTitle(p.id)}</Button>
            <p className="vl-muted">{presetNote(p)}</p>
          </li>
        ))}
      </ul>
      {props.applied === undefined ? null : <p role="status">{t('tx.preset.applied', { name: presetTitle(props.applied) })}</p>}
    </div>
  );
}

/** Shown on demand; recomputed from the draft on every render, which is cheap (a handful of questions, no file). */
export function DryRunPreview(props: { value: PolicyValue; saved: PolicyValue | undefined }) {
  const [open, setOpen] = useState(false);
  const result = open ? previewPolicy(props.value, props.saved) : undefined;
  const keeps = Object.keys(props.saved?.overrides ?? {}).length > 0;
  return (
    <div>
      <Heading look="sub">{t('tx.dry.title')}</Heading>
      <p className="vl-muted">{t('tx.dry.note')}</p>
      <Button aria-expanded={open} onClick={() => { setOpen(!open); }}>{open ? t('tx.dry.hide') : t('tx.dry.show')}</Button>
      {open && result === undefined ? <Muted>{t('tx.dry.none')}</Muted> : null}
      {result === undefined ? null : (
        <div>
          <p aria-live="polite">
            {t('tx.dry.summary', { r: result.releasedCount, n: result.rows.length, s: result.spentBits, b: result.budgetBits })}
          </p>
          {keeps ? <Muted>{t('tx.dry.kept')}</Muted> : null}
          <ul className="vl-list">
            {result.rows.map((row) => (
              <li key={row.id} className="vl-item">
                <code className="vl-mono vl-probe">{row.text}</code>
                {row.decision.kind === 'release' ? (
                  <div className="vl-row">
                    <Lozenge appearance="success">{t('tx.dry.release')}</Lozenge>
                    <CostLozenge bits={row.decision.costBits} />
                  </div>
                ) : (
                  <RefusalNote rule={row.decision.rule} detail={row.decision.detail} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
