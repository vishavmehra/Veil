// The "what if the plan moves?" card on the supplier's Schedule tab (P2, design-doc §12.4). Reads the plan once, then lets
// the supplier stack changes and see the milestone's figures and ladder step for the scenario. Local to this device:
// nothing is sent or recorded, and the verified date is not touched. The words and the figures come from shared/what-if
// and copy.ts.
import { useState } from 'react';
import type { WhatIfChange } from '@veil/core';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import {
  addChange,
  buildChange,
  daysText,
  describeChange,
  evaluateWhatIf,
  loadWhatIfPlan,
  refusalLine,
  taskChoices,
  whatIfLines,
} from '../shared/what-if';
import type { LoadedWhatIf, WhatIfPlan } from '../shared/what-if';
import { Button, Card, ErrorNote, Field, Muted } from '../shared/ui';

type Kind = WhatIfChange['kind'];
const KINDS: readonly Kind[] = ['slip', 'remove', 'block', 'wait'];
const KIND_TEXT = {
  slip: 'tx.whatif.kind.slip',
  remove: 'tx.whatif.kind.remove',
  block: 'tx.whatif.kind.block',
  wait: 'tx.whatif.kind.wait',
} as const;

/** `initial` is a plan already loaded, with a scenario already built: the card's first paint (as `PolicyForm`'s is). */
export function WhatIf(props: { milestone: string; initial?: { plan: WhatIfPlan; changes?: WhatIfChange[] } }) {
  const milestone = props.milestone.trim();
  const [busy, setBusy] = useState(false);
  // Remembers which milestone the plan is for, so editing the box never leaves a scenario under the wrong key.
  const [shown, setShown] = useState<{ milestone: string; load: LoadedWhatIf } | undefined>(
    props.initial === undefined ? undefined : { milestone, load: { kind: 'ready', plan: props.initial.plan } },
  );
  const [changes, setChanges] = useState<WhatIfChange[]>(props.initial?.changes ?? []);
  const [kind, setKind] = useState<Kind>('slip');
  const [task, setTask] = useState<number | undefined>(undefined);
  const [by, setBy] = useState<number | undefined>(undefined);
  const [days, setDays] = useState('1');
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  async function load(): Promise<void> {
    setBusy(true);
    const result = await loadWhatIfPlan(forgeInvoke, milestone);
    setShown({ milestone, load: result });
    setChanges([]);
    setTask(undefined);
    setBy(undefined);
    setRefusal(undefined);
    setBusy(false);
  }

  const current = shown === undefined || shown.milestone !== milestone ? undefined : shown.load;
  const plan = current?.kind === 'ready' ? current.plan : undefined;
  const choices = plan === undefined ? [] : taskChoices(plan);
  const taskIdx = task ?? choices[0]?.idx ?? 0;
  const byIdx = by ?? choices.find((c) => c.idx !== taskIdx)?.idx ?? taskIdx;
  const outcome = plan === undefined ? undefined : evaluateWhatIf(plan, changes);
  const lines =
    outcome === undefined ? [] : outcome.kind === 'error' || changes.length > 0 ? whatIfLines(outcome) : [t('tx.whatif.loaded')];

  function add(): void {
    if (plan === undefined) return;
    const r = addChange(plan, changes, buildChange(kind, taskIdx, byIdx, days));
    if (r.kind === 'added') {
      setChanges(r.changes);
      setRefusal(undefined);
    } else {
      setRefusal(refusalLine(r.error));
    }
  }

  return (
    <Card title={t('tx.whatif.title')} id="sch-whatif">
      <Muted>{t('tx.whatif.intro')}</Muted>
      <Button isDisabled={busy || milestone === ''} onClick={() => { void load(); }}>
        {busy ? t('tx.whatif.loading') : t('tx.whatif.load')}
      </Button>
      {current?.kind === 'failed' ? <ErrorNote message={t('tx.whatif.failed')} /> : null}
      {plan === undefined ? null : (
        <div>
          <Field label={t('tx.whatif.kind')}>
            <select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setRefusal(undefined); }}>
              {KINDS.map((k) => (
                <option key={k} value={k}>{t(KIND_TEXT[k])}</option>
              ))}
            </select>
          </Field>
          <Field label={t('tx.whatif.task')}>
            <select value={taskIdx} onChange={(e) => { setTask(Number(e.target.value)); }}>
              {choices.map((c) => (
                <option key={c.idx} value={c.idx}>{t('tx.whatif.choice', { task: c.label, days: daysText(c.days) })}</option>
              ))}
            </select>
          </Field>
          {kind === 'block' ? (
            <Field label={t('tx.whatif.by')}>
              <select value={byIdx} onChange={(e) => { setBy(Number(e.target.value)); }}>
                {choices.map((c) => (
                  <option key={c.idx} value={c.idx}>{t('tx.whatif.choice', { task: c.label, days: daysText(c.days) })}</option>
                ))}
              </select>
            </Field>
          ) : null}
          {kind === 'slip' || kind === 'wait' ? (
            <Field label={kind === 'slip' ? t('tx.whatif.days.slip') : t('tx.whatif.days.wait')}>
              <input type="number" step={1} value={days} onChange={(e) => { setDays(e.target.value); }} />
            </Field>
          ) : null}
          <Button appearance="primary" isDisabled={choices.length === 0} onClick={add}>
            {t('tx.whatif.add')}
          </Button>
          {refusal === undefined ? null : <ErrorNote message={refusal} />}

          <h3>{t('tx.whatif.scenario')}</h3>
          {changes.length === 0 ? (
            <Muted>{t('tx.whatif.scenario.none')}</Muted>
          ) : (
            <ul className="vl-list">
              {changes.map((c, i) => {
                const text = describeChange(plan, c);
                return (
                  <li key={`${i}-${text}`}>
                    {text}{' '}
                    <Button aria-label={`${t('tx.whatif.drop')}: ${text}`} onClick={() => { setChanges(changes.filter((_, j) => j !== i)); setRefusal(undefined); }}>
                      {t('tx.whatif.drop')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {changes.length === 0 ? null : (
            <Button onClick={() => { setChanges([]); setRefusal(undefined); }}>{t('tx.whatif.clear')}</Button>
          )}
        </div>
      )}
      <div role="status">
        {lines.map((line, i) => (
          <p key={line}>{i === 0 && changes.length > 0 ? <strong>{line}</strong> : line}</p>
        ))}
      </div>
      {lines.includes(t('tx.whatif.local')) ? null : <Muted>{t('tx.whatif.local')}</Muted>}
    </Card>
  );
}
