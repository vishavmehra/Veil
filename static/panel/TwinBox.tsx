// "Try on a synthetic file", in the compose box (p2-synthetic-twin). It reads the question's text and the kind of file and
// nothing else: no ticket, no partner, no resolver. A run is shown only while the text it ran on is still in the box.
import { useState } from 'react';
import { t } from '../shared/copy';
import { runOnTwin } from '../shared/twin';
import type { TwinRun } from '../shared/twin';
import { Button, LiveRegion, Muted } from '../shared/ui';
import { TwinResult } from './TwinResult';

const FIRST_SEED = 1;

interface Shown {
  text: string;
  schemaId: string;
  run: TwinRun;
}

export function TwinBox(props: { text: string; schemaId: string }) {
  const [seed, setSeed] = useState(FIRST_SEED);
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const [spoken, setSpoken] = useState('');
  // A result belongs to the question it ran on. Edit the question and it is gone, not left to describe the wrong text.
  const current = shown !== undefined && shown.text === props.text && shown.schemaId === props.schemaId ? shown.run : undefined;

  function go(next: number): void {
    const run = runOnTwin(props.text, props.schemaId, next);
    setSeed(next);
    setShown({ text: props.text, schemaId: props.schemaId, run });
    setSpoken(run.kind === 'answer' ? `${t('tx.twin.label')} ${t('tx.twin.answer', { a: run.line })}` : t('tx.twin.label'));
  }

  return (
    <div className="vl-twin-box">
      <p><strong>{t('tx.twin.title')}</strong></p>
      <Muted>{t('tx.twin.note')}</Muted>
      <div className="vl-row">
        <Button isDisabled={props.text.trim() === ''} onClick={() => { go(FIRST_SEED); }}>{t('tx.twin.run')}</Button>
        {current?.kind === 'answer' ? <Button onClick={() => { go(seed + 1); }}>{t('tx.twin.another')}</Button> : null}
      </div>
      {current === undefined ? null : <TwinResult run={current} />}
      <LiveRegion message={spoken} />
    </div>
  );
}
