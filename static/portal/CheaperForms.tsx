// Under an incoming question that costs bits: other forms of the same question with a smaller answer, found with the gate's
// own typer and cost (core `lessDisclosing`) on the question's text and the schema in force, never a file. Declining a
// question still charges it (design-doc §7). With `ask`, the owner can also ask the partner to send the first form instead
// (least-disclosure request, owner approval 2026-12-18): the backend picks the same form and sends it; nothing is refunded.
import { lessDisclosing } from '@veil/core';
import type { Schema } from '@veil/core';
import { useMemo, useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { Button, CostLozenge, ErrorNote, Muted } from '../shared/ui';

export function CheaperForms(props: {
  text: string;
  schema: Schema;
  partner: string;
  /** The received question and its ticket: shows "Ask for a cheaper form". Absent, the list is read-only. */
  ask?: { probeId: string; scope: string };
}) {
  const options = useMemo(() => lessDisclosing(props.text, props.schema), [props.text, props.schema]);
  if (options.length === 0) return null;
  return (
    <div>
      <p><strong>{t('tx.portal.less.title')}</strong></p>
      <Muted>{props.ask === undefined ? t('tx.portal.less.note', { partner: props.partner }) : t('tx.ask.portal.note', { partner: props.partner })}</Muted>
      <ul className="vl-list">
        {options.map((o) => (
          <li className="vl-item" key={o.text}>
            <code className="vl-mono vl-probe">{o.text}</code>
            <div className="vl-row">
              <CostLozenge bits={o.costBits} />
              <span className="vl-muted">{t('tx.less.answers', { n: o.outputs })}</span>
            </div>
          </li>
        ))}
      </ul>
      {props.ask === undefined ? null : <AskCheaper {...props.ask} partner={props.partner} />}
    </div>
  );
}

type AskState = { kind: 'idle' } | { kind: 'asking' } | { kind: 'sent'; text: string } | { kind: 'failed'; reason: string };

/** The button, and what became of the request. One request per question: the backend refuses a second. */
export function AskCheaper(props: { probeId: string; scope: string; partner: string }) {
  const [state, setState] = useState<AskState>({ kind: 'idle' });

  async function ask(): Promise<void> {
    setState({ kind: 'asking' });
    try {
      const sent = await forgeInvoke('probe.askCheaper', { probeId: props.probeId, scope: props.scope });
      setState({ kind: 'sent', text: sent.text });
    } catch (e) {
      setState({ kind: 'failed', reason: e instanceof Error ? e.message : String(e) });
    }
  }

  if (state.kind === 'sent') {
    return (
      <p role="status">
        {t('tx.ask.portal.sent', { partner: props.partner })} <code className="vl-mono">{state.text}</code>
      </p>
    );
  }
  return (
    <div>
      <Muted>{t('tx.ask.portal.what')}</Muted>
      <div className="vl-row">
        <Button isDisabled={state.kind === 'asking'} onClick={() => { void ask(); }}>
          {state.kind === 'asking' ? t('tx.ask.portal.asking') : t('tx.ask.portal.button')}
        </Button>
      </div>
      {state.kind === 'failed' ? <ErrorNote message={t('tx.ask.portal.failed', { reason: state.reason })} /> : null}
    </div>
  );
}
