// Two helpers for the compose box (roadmap §2.2 #11). Both work on the question's text and the schema only: no file, no
// ledger. Neither sends a question. A draft fills the text box for a person to read; a cheaper form replaces the text only
// when the person presses its button. The one backend call here is the English box's "Ask a model to draft it", made only
// when the person presses it, with their sentence and a schema id (`agent.claim`). Sending is always the person's own
// step, through the gate.
import { draftFromEnglish, lessDisclosing, SCHEMAS } from '@veil/core';
import type { EnglishResult } from '@veil/core';
import { useMemo, useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { askModel, modelSaid, offersModel } from '../shared/claim-model';
import type { ModelState } from '../shared/claim-model';
import { t } from '../shared/copy';
import { Button, CostLozenge, ErrorNote, Field, Muted } from '../shared/ui';

const schemaOf = (id: string) => (Object.hasOwn(SCHEMAS, id) ? SCHEMAS[id] : undefined);

/**
 * "Or say it in English": fills the question box with a draft and lists the words the draft did not use. When the built-in
 * drafter cannot place the words, a button offers to ask a model (`agent.claim`). The model is never asked on its own: the
 * person sees what it is sent first, and what comes back only fills the question box for them to read, edit and send.
 */
export function EnglishBox(props: { schemaId: string; onDraft: (text: string) => void }) {
  const [english, setEnglish] = useState('');
  const [result, setResult] = useState<EnglishResult | undefined>(undefined);
  const [model, setModel] = useState<ModelState>({ kind: 'idle' });
  const said = modelSaid(model);

  function draft(): void {
    const schema = schemaOf(props.schemaId);
    if (schema === undefined || english.trim() === '') return;
    const r = draftFromEnglish(english, schema);
    setResult(r);
    setModel({ kind: 'idle' });
    const first = r.drafts[0];
    if (first !== undefined) props.onDraft(first.text);
  }

  async function ask(): Promise<void> {
    setModel({ kind: 'asking' });
    const outcome = await askModel(forgeInvoke, english, props.schemaId);
    if (outcome.draft !== undefined) props.onDraft(outcome.draft);
    setModel(outcome.state);
  }

  return (
    <div>
      <Field label={t('tx.claim.english')}>
        <input
          type="text"
          value={english}
          placeholder={t('tx.claim.english.placeholder')}
          onChange={(e) => { setEnglish(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') draft(); }}
        />
      </Field>
      <div className="vl-row">
        <Button isDisabled={english.trim() === ''} onClick={draft}>{t('tx.claim.draft')}</Button>
      </div>
      {result === undefined ? null : (
        <div aria-live="polite">
          {result.drafts.length > 0 ? <p>{t('tx.claim.drafted')}</p> : null}
          {result.problem === 'nothing-understood' ? <p>{t('tx.claim.nothing')}</p> : null}
          {result.problem === 'unclear' ? <p>{t('tx.claim.unclear')}</p> : null}
          {result.unused.length === 0 ? null : <p>{t('tx.claim.unused', { w: result.unused.join(', ') })}</p>}
          {result.drafts.length > 0 ? <Muted>{t('tx.claim.method')}</Muted> : null}
          {offersModel(result) ? (
            <div>
              <Muted>{t('tx.claim.model.note', { schema: props.schemaId })}</Muted>
              <div className="vl-row">
                <Button isDisabled={model.kind === 'asking' || english.trim() === ''} onClick={() => { void ask(); }}>
                  {model.kind === 'asking' ? t('tx.claim.model.asking') : t('tx.claim.model.ask')}
                </Button>
              </div>
            </div>
          ) : null}
          {said === undefined ? null : said.error ? <ErrorNote message={said.text} /> : <p>{said.text}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * Other forms of the written question that cost fewer bits. Shows nothing when there is nothing cheaper to offer. `note`
 * replaces the usual line when the question is one that was already sent and went unanswered or was refused for budget.
 */
export function LessBox(props: { text: string; schemaId: string; note?: string; onUse: (text: string) => void }) {
  const options = useMemo(() => {
    const schema = schemaOf(props.schemaId);
    return schema === undefined ? [] : lessDisclosing(props.text, schema);
  }, [props.text, props.schemaId]);
  if (options.length === 0) return null;
  return (
    <div>
      <p><strong>{t('tx.less.title')}</strong></p>
      <Muted>{props.note ?? t('tx.less.note')}</Muted>
      <ul className="vl-list">
        {options.map((o) => (
          <li className="vl-item" key={o.text}>
            <code className="vl-mono vl-probe">{o.text}</code>
            <div className="vl-row">
              <CostLozenge bits={o.costBits} />
              <span className="vl-muted">{t('tx.less.answers', { n: o.outputs })}</span>
              <Button onClick={() => { props.onUse(o.text); }}>{t('tx.less.use')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The cheaper form the data owner asked for in place of a question this site sent (least-disclosure request, owner approval
 * 2026-12-18). "Use this question" only fills the question box: sending it is the person's own step, through the gate. The
 * first question is not withdrawn and its cost stays.
 */
export function RequestedForm(props: { form: { text: string; costBits: number }; onUse: (text: string) => void }) {
  return (
    <div>
      <p><strong>{t('tx.ask.panel.title')}</strong></p>
      <Muted>{t('tx.ask.panel.note')}</Muted>
      <code className="vl-mono vl-probe">{props.form.text}</code>
      <div className="vl-row">
        <CostLozenge bits={props.form.costBits} />
        <Button onClick={() => { props.onUse(props.form.text); }}>{t('tx.less.use')}</Button>
      </div>
    </div>
  );
}
