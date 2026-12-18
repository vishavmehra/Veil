// The History page (P1 single-event disclosure, roadmap §2.2 #2, D-65): the data owner picks one event of the recorded
// history, sees every field that would be revealed, and either downloads it as a file for an auditor (nothing crosses) or
// shows it to a paired partner (`log.disclose`: charged, in the Inspector). Anyone can check such a file here, in the
// browser, with no backend call.
import { COST_DISCLOSURE_BITS } from '@veil/core';
import type { LeafDisclosure, LogEvent } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke, ticketScope } from '../shared/bridge';
import { t } from '../shared/copy';
import { checkDisclosureText, disclosureFileText } from '../shared/disclosure-file';
import type { FileVerdict } from '../shared/disclosure-file';
import { formatEpoch } from '../shared/format';
import { usePoll } from '../shared/hooks';
import { download } from '../shared/download';
import { isIssueKey } from '../shared/scope';
import { Button, Card, Empty, ErrorNote, Field, Muted } from '../shared/ui';
import { PartnerPicker, usePartners } from './PartnerPicker';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The eight fields of a leaf, labelled: exactly what the other side holds once the event is shown. */
function Fields(props: { leaf: LeafDisclosure['leaf'] }) {
  const { leaf } = props;
  const rows: [string, string][] = [
    [t('tx.hist.f.seq'), String(leaf.seq)],
    [t('tx.hist.f.type'), t(`tx.hist.type.${leaf.type}`)],
    [t('tx.hist.f.subject'), leaf.subject],
    [t('tx.hist.f.actor'), leaf.actorHash],
    [t('tx.hist.f.time'), formatEpoch(leaf.sourceAt)],
    [t('tx.hist.f.source'), leaf.sourceId],
    [t('tx.hist.f.digest'), leaf.digest],
    [t('tx.hist.f.salt'), leaf.salt],
  ];
  return (
    <dl className="vl-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd><code className="vl-mono">{value}</code></dd>
        </div>
      ))}
    </dl>
  );
}

export function HistoryTab() {
  const first = usePoll(() => forgeInvoke('log.events', { before: null }), 10000, []);
  const [more, setMore] = useState<LogEvent[]>([]);
  const [cursor, setCursor] = useState<number | null | undefined>(undefined);
  const [listError, setListError] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<{ out: { disclosure: LeafDisclosure; signKey: string } } | undefined>(undefined);
  const [chooseError, setChooseError] = useState<string | undefined>(undefined);
  const [verdict, setVerdict] = useState<FileVerdict | undefined>(undefined);

  const rows = [...new Map([...(first.data?.items ?? []), ...more].map((e) => [e.seq, e])).values()].sort((a, b) => b.seq - a.seq);
  const next = cursor === undefined ? first.data?.next ?? null : cursor;
  const size = first.data?.size ?? 0;

  async function showOlder(): Promise<void> {
    if (next === null) return;
    setListError(undefined);
    try {
      const page = await forgeInvoke('log.events', { before: next });
      setMore((prev) => [...prev, ...page.items]);
      setCursor(page.next);
    } catch (e) {
      setListError(message(e));
    }
  }

  async function choose(seq: number): Promise<void> {
    setChooseError(undefined);
    try {
      setChosen({ out: await forgeInvoke('log.export', { seq }) });
    } catch (e) {
      setChosen(undefined);
      setChooseError(message(e));
    }
  }

  const out = chosen?.out;
  const fileText = out === undefined ? '' : disclosureFileText(out.disclosure, out.signKey);

  return (
    <div>
      <h2>{t('tx.hist.title')}</h2>
      <p className="vl-muted">{t('tx.hist.lead')}</p>

      <Card title={t('tx.hist.title')} id="history-list" aside={size > 0 ? <span className="vl-muted">{t('tx.hist.size', { n: size })}</span> : undefined}>
        {first.error === undefined ? null : <ErrorNote message={t('tx.hist.error', { reason: first.error })} />}
        {rows.length === 0 ? <Empty>{t('tx.hist.empty')}</Empty> : (
          <div className="vl-scroll">
            <table className="vl-table vl-events">
              <thead>
                <tr>
                  <th scope="col">{t('tx.hist.col.n')}</th>
                  <th scope="col">{t('tx.hist.col.type')}</th>
                  <th scope="col">{t('tx.hist.col.subject')}</th>
                  <th scope="col">{t('tx.hist.col.time')}</th>
                  <th scope="col"><span className="vl-sr-only">{t('tx.hist.choose')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.seq} data-selected={out?.disclosure.leaf.seq === e.seq}>
                    <td className="vl-num">{e.seq}</td>
                    <td>{t(`tx.hist.type.${e.type}`)}</td>
                    <td><code className="vl-mono">{e.subject}</code></td>
                    <td className="vl-time">{formatEpoch(e.sourceAt)}</td>
                    <td>
                      <Button spacing="compact" aria-label={t('tx.hist.choose.aria', { n: e.seq })} onClick={() => { void choose(e.seq); }}>
                        {t('tx.hist.choose')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next === null ? null : <Button onClick={() => { void showOlder(); }}>{t('tx.hist.more')}</Button>}
        {listError === undefined ? null : <ErrorNote message={t('tx.hist.error', { reason: listError })} />}
        {chooseError === undefined ? null : <ErrorNote message={chooseError} />}
      </Card>

      {out === undefined ? null : (
        <Card title={t('tx.hist.reveals.title')} id="history-reveals">
          <p role="status">{t('tx.hist.chosen', { n: out.disclosure.leaf.seq })}</p>
          <p>{t('tx.hist.reveals.lead', { n: out.disclosure.head.size })}</p>
          <Fields leaf={out.disclosure.leaf} />
          <Muted>{t('tx.hist.not')}</Muted>
          <div className="vl-row">
            <Button
              appearance="primary"
              onClick={() => { download(`veil-event-${out.disclosure.leaf.seq}.json`, 'application/json', fileText); }}
            >
              {t('tx.hist.file.button')}
            </Button>
          </div>
          <Muted>{t('tx.hist.file.note')}</Muted>
          <details>
            <summary>{t('tx.hist.file.text')}</summary>
            <textarea readOnly value={fileText} rows={8} aria-label={t('tx.hist.file.text')} />
          </details>
        </Card>
      )}

      {out === undefined ? null : <SendEvent key={out.disclosure.leaf.seq} seq={out.disclosure.leaf.seq} />}

      <CheckFile verdict={verdict} onVerdict={setVerdict} />
    </div>
  );
}

/**
 * Show the chosen event to a paired partner (`log.disclose`). Unlike the file, this crosses: it is charged to the ticket the
 * owner names and shows in the Inspector. The cost is said before the click. One click sends; the button is off while it runs.
 */
export function SendEvent(props: { seq: number }) {
  const { partners } = usePartners();
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [ticket, setTicket] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | undefined>(undefined);
  const partner = chosen ?? partners[0]?.id;
  const key = ticket.trim();
  const ready = partner !== undefined && isIssueKey(key);

  async function send(): Promise<void> {
    if (partner === undefined || !isIssueKey(key)) return;
    setBusy(true);
    setResult(undefined);
    try {
      await forgeInvoke('log.disclose', { partner, seq: props.seq, scope: ticketScope(key) });
      setResult({ ok: true, text: t('tx.hist.send.done', { n: props.seq }) });
    } catch (e) {
      setResult({ ok: false, text: t('tx.hist.send.failed', { reason: message(e) }) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('tx.hist.send.title')} id="history-send">
      <p>{t('tx.hist.send.lead')}</p>
      <PartnerPicker value={partner} onChange={setChosen} />
      <Field label={t('tx.hist.send.ticket')}>
        <input type="text" value={ticket} onChange={(e) => { setTicket(e.target.value); setResult(undefined); }} />
      </Field>
      <Muted>{t('tx.hist.send.cost', { c: COST_DISCLOSURE_BITS })}</Muted>
      <div className="vl-row">
        <Button appearance="primary" isDisabled={!ready || busy} onClick={() => { void send(); }}>
          {t('tx.hist.send.button')}
        </Button>
      </div>
      {ready ? null : <Muted>{t('tx.hist.send.need')}</Muted>}
      {result === undefined ? null : result.ok ? <p role="status">{result.text}</p> : <ErrorNote message={result.text} />}
    </Card>
  );
}

/** Check an event file (an auditor's side). The verdict names the site id the key hashes to and says what that is not. */
export function CheckFile(props: { verdict: FileVerdict | undefined; onVerdict: (v: FileVerdict) => void }) {
  const { verdict } = props;
  return (
    <Card title={t('tx.hist.check.title')} id="history-check">
      <Muted>{t('tx.hist.check.note')}</Muted>
      <label className="vl-row">
        <span>{t('tx.hist.check.file')}</span>
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f === undefined) return;
            void f.text().then((text) => { props.onVerdict(checkDisclosureText(text)); });
          }}
        />
      </label>
      {verdict === undefined ? null : verdict.ok ? (
        <div>
          <p role="status">{t('tx.hist.check.ok', { org: verdict.org, n: verdict.file.head.size })}</p>
          <Muted>{t('tx.hist.check.who', { org: verdict.org })}</Muted>
          <Fields leaf={verdict.file.leaf} />
          <Muted>{t('tx.hist.not')}</Muted>
        </div>
      ) : (
        <ErrorNote message={verdict.reason === 'invalid' ? t('tx.hist.check.invalid') : t(`tx.hist.check.bad.${verdict.reason}`)} />
      )}
    </Card>
  );
}
