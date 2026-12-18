// The agent's conclusion as the vendor reads it: the cause, what it means, what to check, and the answers it rests on
// (AT-14). It takes the text `agent.next` sent and the answers received, and shows words only, never that text itself.
import type { AnswerItem } from '@veil/core';
import { diagnosisViewFor } from '../shared/diagnosis-view';
import { t } from '../shared/copy';
import { Heading } from '../shared/outline';

/** `schemaId` is the kind of file the run was over (default: request logs): its pack holds the causes the conclusion names. */
export function DiagnosisBlock(props: { raw: string; answers: readonly AnswerItem[]; schemaId?: string }) {
  const view = diagnosisViewFor(props.raw, props.answers, props.schemaId ?? 'har/1');
  return (
    <div role="status">
      <Heading look="sub">{view.headline}</Heading>
      {view.title === '' ? null : <p><strong>{view.title}</strong></p>}
      {view.explain === '' ? null : <p>{view.explain}</p>}
      {view.fix === '' ? null : <p>{view.fix}</p>}
      {view.possible.length === 0 ? null : (
        <>
          <p className="vl-muted">{t('tx.panel.diagnosis.possible')}</p>
          <ul>{view.possible.map((title) => <li key={title}>{title}</li>)}</ul>
        </>
      )}
      {view.cited.length === 0 ? null : (
        <>
          <p className="vl-muted">{t('tx.panel.diagnosis.cited')}</p>
          <ul className="vl-list">
            {view.cited.map((c) => (
              <li className="vl-item" key={c.question}>
                <code className="vl-mono vl-probe">{c.question}</code>
                <p className="vl-answer"><strong>{c.answer}</strong></p>
              </li>
            ))}
          </ul>
        </>
      )}
      {view.basis === '' ? null : <p className="vl-muted">{view.basis}</p>}
    </div>
  );
}
