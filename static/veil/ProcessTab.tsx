// Process record (P2, docs/plans/p2-process-absence-proofs.md). The data owner picks a stretch of this site's own history and a
// rule, the backend builds the file, this browser checks it with the site's own key, and only then is it offered for saving. Veil
// sends the file nowhere (no egress, no ledger row: the owner hands it over). Before the Save button works, the screen has said
// exactly what the file shows, what it does not, and that whoever gets it sees every event listed, and the owner has ticked that.
import { LEAF_TYPES, PROCESS_PROOF_MAX_LEAVES } from '@veil/core';
import type { ProcessCheck, ProcessProofFile } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import { usePoll } from '../shared/hooks';
import {
  DEFAULT_RULE_FORM,
  checkFile,
  checkSentence,
  fileText,
  rangeFromForm,
  refusalSentence,
  ruleFromForm,
  ruleSentence,
  sourceTime,
  typeText,
} from '../shared/process-proof';
import type { RuleForm } from '../shared/process-proof';
import { Button, Card, ErrorNote, Field, Muted } from '../shared/ui';

type Made = { kind: 'refused'; text: string } | { kind: 'ready'; file: ProcessProofFile; check: ProcessCheck };

const SHOWN: readonly CopyId[] = [
  'tx.process.f.n',
  'tx.process.f.kind',
  'tx.process.f.item',
  'tx.process.f.time',
  'tx.process.f.source',
  'tx.process.f.actor',
  'tx.process.f.digest',
  'tx.process.f.salt',
];

/** Offer a file to the user. VERIFY IN FORGE: downloads from the sandboxed frame; the text box below is the fallback. */
function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function KindSelect(props: { label: string; value: RuleForm['type']; onChange: (v: RuleForm['type']) => void }) {
  return (
    <Field label={props.label}>
      <select value={props.value} onChange={(e) => { props.onChange(e.target.value as RuleForm['type']); }}>
        {LEAF_TYPES.map((type) => (
          <option key={type} value={type}>{typeText(type)}</option>
        ))}
      </select>
    </Field>
  );
}

export function ProcessTab() {
  const head = usePoll(() => forgeInvoke('log.head', {}), 20_000, []);
  const size = head.data?.size;
  const [first, setFirst] = useState('0');
  const [last, setLast] = useState('');
  const [form, setForm] = useState<RuleForm>(DEFAULT_RULE_FORM);
  const [made, setMade] = useState<Made | undefined>(undefined);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  // Any change to the form drops the file on screen: what is previewed is always what was asked for.
  const edit = (change: () => void): void => {
    change();
    setMade(undefined);
    setAck(false);
  };

  const range = size === undefined ? undefined : rangeFromForm(first, last, size);
  const rule = ruleFromForm(form);

  async function build(): Promise<void> {
    setError(undefined);
    if (range === undefined) return setMade({ kind: 'refused', text: t('tx.process.bad.range') });
    if (range.to - range.from > PROCESS_PROOF_MAX_LEAVES) {
      return setMade({ kind: 'refused', text: t('tx.process.bad.toomany', { max: PROCESS_PROOF_MAX_LEAVES }) });
    }
    setBusy(true);
    try {
      const res = await forgeInvoke('log.processProof', { from: range.from, to: range.to, rule });
      setAck(false);
      setMade(res.ok ? { kind: 'ready', file: res.file, check: checkFile(res.file) } : { kind: 'refused', text: refusalSentence(res) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const ready = made?.kind === 'ready' ? made : undefined;
  const offered = ready !== undefined && ready.check.ok;

  return (
    <div>
      <h2>{t('tx.process.title')}</h2>
      <Muted>{t('tx.process.intro')}</Muted>
      <Card title={t('tx.process.rule')} id="process-rule">
        {size === undefined ? null : (
          <Muted>{size === 0 ? t('tx.process.size.none') : t('tx.process.size', { n: size, last: size - 1 })}</Muted>
        )}
        <div className="vl-row">
          <Field label={t('tx.process.first')}>
            <input type="text" inputMode="numeric" value={first} onChange={(e) => { edit(() => { setFirst(e.target.value); }); }} />
          </Field>
          <Field label={t('tx.process.last')}>
            <input type="text" inputMode="numeric" value={last} onChange={(e) => { edit(() => { setLast(e.target.value); }); }} />
          </Field>
        </div>
        {range === undefined ? null : <Muted>{t('tx.process.count', { n: range.to - range.from, max: PROCESS_PROOF_MAX_LEAVES })}</Muted>}
        <Field label={t('tx.process.rule')}>
          <select
            value={form.kind}
            onChange={(e) => { edit(() => { setForm({ ...form, kind: e.target.value as RuleForm['kind'] }); }); }}
          >
            <option value="needs-earlier">{t('tx.process.rule.needs')}</option>
            <option value="never">{t('tx.process.rule.never')}</option>
          </select>
        </Field>
        {form.kind === 'never' ? (
          <KindSelect label={t('tx.process.kind.never')} value={form.type} onChange={(type) => { edit(() => { setForm({ ...form, type }); }); }} />
        ) : (
          <>
            <KindSelect label={t('tx.process.kind.trigger')} value={form.trigger} onChange={(trigger) => { edit(() => { setForm({ ...form, trigger }); }); }} />
            <KindSelect label={t('tx.process.kind.needs')} value={form.needs} onChange={(needs) => { edit(() => { setForm({ ...form, needs }); }); }} />
            <label className="vl-row">
              <input
                type="checkbox"
                checked={form.sameSubject}
                onChange={(e) => { edit(() => { setForm({ ...form, sameSubject: e.target.checked }); }); }}
              />
              <span>{t('tx.process.same')}</span>
            </label>
          </>
        )}
        <p>{ruleSentence(rule)}</p>
        <Button appearance="primary" isDisabled={busy || size === undefined || size === 0} onClick={() => { void build(); }}>
          {t('tx.process.build')}
        </Button>
      </Card>

      {head.error === undefined ? null : <ErrorNote message={head.error} />}
      {error === undefined ? null : <ErrorNote message={error} />}
      {made?.kind === 'refused' ? <p role="status">{made.text}</p> : null}

      {ready === undefined ? null : (
        <Card title={t('tx.process.ready', { n: ready.file.proof.leaves.length, from: ready.file.proof.from, last: ready.file.proof.to - 1 })} id="process-file">
          <p role="status">{checkSentence(ready.check)}</p>
          {!offered ? null : (
            <>
              <p>{ruleSentence(ready.file.proof.rule)}</p>
              <p>{t('tx.process.shown')}</p>
              <ul>
                {SHOWN.map((id) => (
                  <li key={id}>{t(id)}</li>
                ))}
              </ul>
              <p>{t('tx.process.hidden')}</p>
              <p>{t('tx.process.not')}</p>
              <p><strong>{t('tx.process.handover')}</strong></p>
              <table className="vl-table">
                <thead>
                  <tr>
                    <th scope="col">{t('tx.process.col.n')}</th>
                    <th scope="col">{t('tx.process.col.kind')}</th>
                    <th scope="col">{t('tx.process.col.item')}</th>
                    <th scope="col">{t('tx.process.col.time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ready.file.proof.leaves.map((leaf) => (
                    <tr key={leaf.seq}>
                      <td>{leaf.seq}</td>
                      <td>{typeText(leaf.type)}</td>
                      <td><code className="vl-mono">{leaf.subject}</code></td>
                      <td>{sourceTime(leaf.sourceAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <details>
                <summary>{t('tx.process.text')}</summary>
                <textarea readOnly value={fileText(ready.file)} rows={10} aria-label={t('tx.process.text')} />
              </details>
              <label className="vl-row">
                <input type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); }} />
                <span>{t('tx.process.ack')}</span>
              </label>
              <Button
                appearance="primary"
                isDisabled={!ack}
                onClick={() => {
                  download(`veil-process-${ready.file.proof.from}-${ready.file.proof.to - 1}.json`, fileText(ready.file));
                }}
              >
                {t('tx.process.save')}
              </Button>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
