// Transcript view, export and client-side chain verification (AT-09). The chain is checked here, in the browser,
// before a download is offered; a saved file can be checked again from disk without the backend. The file offered is the
// export signed by the data owner's site (design-doc §14.2, §15), and the owner can close the exchange from here.
import type { SignedTranscript, TranscriptEntry } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from './bridge';
import { t } from './copy';
import { deriveAuto } from './derive';
import { download } from './download';
import { VerifierLink } from './VerifierLink';
import { formatAnswer, formatCost, partnerName } from './format';
import { transcriptHtml, verifySignedEntries, verifyTranscriptFile } from './transcript';
import type { Verification } from './transcript';
import { Button, Card, ErrorNote, Muted } from './ui';

function verdictText(v: Verification): string {
  if ('invalid' in v) return t('tx.insp.verify.invalid');
  if ('ending' in v) return t('tx.insp.verify.ending.bad');
  if (!v.ok) return t('tx.insp.verify.bad', { n: v.at });
  return t('tx.insp.verify.ok', { n: v.entries });
}

export function entryAnswerText(entry: Pick<TranscriptEntry, 'probeText' | 'answer'>): string {
  if (entry.answer === undefined) return '';
  const d = deriveAuto(entry.probeText);
  return d.ok ? formatAnswer(d.typed.shape, entry.answer, d.schema.dictionaries) : JSON.stringify(entry.answer);
}

export function TranscriptPanel(props: {
  partner: string | undefined;
  /** The partner in words, when the caller knows its name; otherwise a short id. */
  partnerText?: string;
  scope: string;
  title?: string;
  onEntries?: (entries: TranscriptEntry[]) => void;
}) {
  const [doc, setDoc] = useState<SignedTranscript | undefined>(undefined);
  const [verdict, setVerdict] = useState<Verification | undefined>(undefined);
  const [fileVerdict, setFileVerdict] = useState<Verification | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [closeNote, setCloseNote] = useState<string | undefined>(undefined);
  const { partner, scope } = props;
  const entries = doc?.entries;

  const load = async (): Promise<void> => {
    if (partner === undefined) return;
    setError(undefined);
    try {
      const got = await forgeInvoke('inspector.exportSigned', { partner, scope });
      setDoc(got);
      setVerdict(verifySignedEntries(got));
      props.onEntries?.(got.entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Closes the exchange (both sites record where the chain ends), then reads the export again so it carries the closing record. */
  const close = async (): Promise<void> => {
    if (partner === undefined) return;
    setError(undefined);
    setCloseNote(undefined);
    try {
      const done = await forgeInvoke('inspector.close', { partner, scope });
      setCloseNote(t('tx.insp.close.done', { n: done.count, partner: props.partnerText ?? partnerName(partner) }));
      await load();
    } catch (e) {
      setError(t('tx.insp.close.failed', { reason: e instanceof Error ? e.message : String(e) }));
    }
  };

  const intact = verdict !== undefined && verdict.ok;
  const json = doc === undefined ? '' : JSON.stringify(doc, null, 2);

  return (
    <Card title={props.title ?? t('tx.portal.transcript.title')} id="transcript">
      <div className="vl-row">
        <Button onClick={() => { void load(); }} isDisabled={partner === undefined}>
          {t('tx.insp.load')}
        </Button>
        <label className="vl-row">
          <span>{t('tx.insp.verify.file')}</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f === undefined) return;
              void f.text().then((text) => { setFileVerdict(verifyTranscriptFile(text)); });
            }}
          />
        </label>
      </div>
      {fileVerdict === undefined ? null : <p role="status">{verdictText(fileVerdict)}</p>}
      {error === undefined ? null : <ErrorNote message={error} />}
      {entries === undefined || verdict === undefined ? null : entries.length === 0 ? (
        <Muted>{t('tx.insp.export.none')}</Muted>
      ) : (
        <>
          <p role="status">{verdictText(verdict)}</p>
          {intact ? <p role="status">{t('tx.insp.verify.ending.ok')}</p> : null}
          <Muted>{doc?.closed === undefined ? t('tx.insp.state.open') : t('tx.insp.state.closed')}</Muted>
          {closeNote === undefined ? null : <p role="status">{closeNote}</p>}
          {/* A table wider than its frame scrolls here, so the scroll box can be reached and moved with the keyboard. */}
          <div className="vl-scroll" role="region" aria-label={t('tx.a11y.transcript')} tabIndex={0}>
            <table className="vl-table">
              <caption className="vl-sr-only">{t('tx.a11y.transcript')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('tx.insp.col.n')}</th>
                  <th scope="col">{t('tx.insp.col.probe')}</th>
                  <th scope="col">{t('tx.insp.col.decision')}</th>
                  <th scope="col">{t('tx.insp.col.answer')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.n}>
                    <th scope="row">{e.n}</th>
                    <td><code className="vl-mono">{e.probeText}</code></td>
                    <td>
                      {e.decision.kind === 'release'
                        ? t('tx.insp.dec.release', { cost: formatCost(e.decision.costBits) })
                        : t('tx.insp.dec.refuse', { rule: e.decision.rule })}
                    </td>
                    <td>{entryAnswerText(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="vl-row">
            <Button
              appearance="primary"
              isDisabled={!intact}
              onClick={() => { download(`veil-transcript-${scope.replace(/\W+/g, '-')}.json`, 'application/json', json); }}
            >
              {t('tx.insp.export.json')}
            </Button>
            <Button
              isDisabled={!intact}
              onClick={() => {
                const title = t('tx.insp.export.page', { partner: props.partnerText ?? partnerName(partner) });
                download('veil-transcript.html', 'text/html', transcriptHtml(title, entries, verdictText(verdict)));
              }}
            >
              {t('tx.insp.export.html')}
            </Button>
            <Button isDisabled={!intact} onClick={() => { void close(); }}>
              {t('tx.insp.close')}
            </Button>
          </div>
          <Muted>{t('tx.insp.export.signed')}</Muted>
          <VerifierLink />
          <Muted>{t('tx.insp.close.note')}</Muted>
          <details>
            <summary>{t('tx.insp.export.text')}</summary>
            <textarea readOnly value={json} rows={8} aria-label={t('tx.insp.export.text')} />
          </details>
        </>
      )}
    </Card>
  );
}
