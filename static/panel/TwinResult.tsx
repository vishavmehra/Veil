// How a run on the synthetic file is drawn (p2-synthetic-twin). Its own block, with the fixed label first, in every
// outcome, and none of what marks a real answer: no cost, no status, no entry in the answers list. Plain elements only,
// so it can be rendered under test.
import { t } from '../shared/copy';
import { refusalText } from '../shared/format';
import type { TwinRun } from '../shared/twin';

export function TwinResult(props: { run: TwinRun }) {
  const { run } = props;
  const refusal = run.kind === 'refused' ? refusalText(run.rule, run.detail) : undefined;
  return (
    <div className="vl-twin" data-synthetic="true">
      <p className="vl-twin-label"><strong>{t('tx.twin.label')}</strong></p>
      {run.kind === 'answer' ? (
        <>
          <p className="vl-twin-answer">{t('tx.twin.answer', { a: run.line })}</p>
          <p className="vl-muted">{t('tx.twin.basis', { s: run.seed, n: run.records })}</p>
        </>
      ) : null}
      {refusal === undefined ? null : (
        <>
          <p>{t('tx.twin.refused')}</p>
          <p>
            <strong>{t('tx.status.refused')}</strong> {refusal.headline}
          </p>
          {refusal.detail === '' ? null : <p className="vl-muted">{refusal.detail}</p>}
        </>
      )}
      {run.kind === 'failed' ? <p>{t('tx.twin.failed')}</p> : null}
    </div>
  );
}
