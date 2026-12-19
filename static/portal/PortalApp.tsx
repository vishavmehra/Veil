// The data owner's panel (JSM portal request): open a file that never leaves this browser, set the policy, and
// answer the partner's questions. Everything about a probe's fate is decided and shown from here; nothing about the
// file goes through `invoke` (I-1).
import { MAX_FILE_BYTES, TICK_MS } from '@veil/core';
import type { InboxItem } from '@veil/core';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { inboxAnnouncement } from '../shared/a11y';
import { forgeInvoke, ticketScope } from '../shared/bridge';
import { t } from '../shared/copy';
import { boundPartner, deriveAuto, inboxStatus, isDue } from '../shared/derive';
import { createEngine, createWorkerEvaluator, EngineError } from '../shared/engine';
import type { Engine, ProbeStatus } from '../shared/engine';
import { formatAnswer, formatBytes, formatCost, partnerName, shortHash } from '../shared/format';
import { useAnnouncer, useChangeCount, useEngine, useOnFresh, usePoll, useTicketKey } from '../shared/hooks';
import { DEFAULT_POLICY, PolicyForm } from '../shared/PolicyForm';
import type { PolicyValue } from '../shared/PolicyForm';
import { consentHolds, hasConsent, rememberConsent, rememberPartnerId } from '../shared/store';
import { BoundaryCrossing, BudgetMeter, Button, Card, CostLozenge, Empty, ErrorNote, Field, LiveRegion, Loading, Muted, Page, RefusalNote, StatusLozenge } from '../shared/ui';
import { CheaperForms, TranscriptPanel } from './lazy-parts';

export interface PortalProps {
  /** Given by the guided demo; otherwise read from the Forge context, or typed. */
  ticketKey?: string;
  demo?: boolean;
  /** The demo's sample file, produced locally. Goes through the same `loadFile` as a file the owner opens. */
  sampleFile?: () => Blob & { name?: string };
  /** The demo's partner: this site, over loopback. Used for the budget meter and the transcript before a probe arrives. */
  partner?: string;
}

function fileErrorText(e: unknown): string {
  if (e instanceof EngineError && e.code === 'too-large') return t('tx.portal.file.toolarge', { max: formatBytes(MAX_FILE_BYTES) });
  return t('tx.portal.file.failed', { reason: e instanceof EngineError ? e.reason : '' });
}

function useEngineOnce(): Engine {
  return useMemo(() => createEngine({ invoke: forgeInvoke, evaluator: createWorkerEvaluator() }), []);
}

export function PortalApp(props: PortalProps) {
  const engine = useEngineOnce();
  const version = useEngine(engine);
  const { key, setKey, loading } = useTicketKey(props.ticketKey);
  const scope = key === undefined ? undefined : ticketScope(key);

  const [policy, setPolicy] = useState<PolicyValue>(DEFAULT_POLICY);
  const [accepted, setAccepted] = useState(false);
  const [restored, setRestored] = useState<PolicyValue | undefined>(undefined);
  const [auto, setAuto] = useState(true);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const [over, setOver] = useState(false);
  const [announcement, say] = useAnnouncer();
  const announced = useRef(new Set<string>());
  const picker = useRef<HTMLInputElement>(null);

  // Settled questions too: an answered one stays listed, and the empty state means no question came (live-check bug 9).
  const inbox = usePoll(scope === undefined ? null : () => forgeInvoke('probe.inbox', { scope, settled: true }), 2000, [scope]);
  const items: InboxItem[] = inbox.data ?? [];
  const partner = boundPartner(items) ?? props.partner; // SEC-02: the meter and transcript follow the ticket's partner
  const ticket = usePoll(
    scope === undefined || partner === undefined ? null : () => forgeInvoke('ledger.get', { partner, scope }),
    3000,
    [scope, partner],
  );
  const file = engine.file();

  useEffect(() => {
    if (partner !== undefined) rememberPartnerId(partner);
  }, [partner]);

  // Live check 3, N5: consent given in this browser for this ticket stands after a reload, while the gate holds the same
  // policy (store.ts). Not in the guided demo, whose runs start from the same steps.
  useEffect(() => {
    if (scope === undefined || props.demo === true || !hasConsent(scope)) return;
    let live = true;
    void (async () => {
      const held = await forgeInvoke('gate.getPolicy', { scope });
      if (!live || !consentHolds(scope, held)) return;
      const value: PolicyValue = { schemaId: held.schemaId, budgetBits: held.budgetBits, overrides: held.labelOverrides };
      await engine.setPolicy(value.schemaId, value.overrides);
      if (!live) return;
      setPolicy(value);
      setRestored(value);
      setAccepted(true);
    })().catch(() => undefined); // not restored: the button is there, as before
    return () => { live = false; };
  }, [scope, engine, props.demo]);

  // With the owner's standing consent (the policy was accepted), release-decided probes are answered as they arrive.
  useEffect(() => {
    if (!accepted || !auto || scope === undefined || engine.file() === undefined) return;
    for (const item of items) {
      if (isDue(item, partner) && engine.statusOf(item.probe.id) === undefined) engine.submit(item, scope);
    }
  }, [items, partner, accepted, auto, scope, engine, version]);

  // Tell screen readers what left, with its cost (design-doc §21).
  useEffect(() => {
    for (const item of items) {
      const record = engine.statusOf(item.probe.id);
      if (record?.status !== 'released' || announced.current.has(item.probe.id)) continue;
      announced.current.add(item.probe.id);
      say(`${t('tx.status.released')}. ${formatCost(record.costBits)}.`);
    }
  }, [items, engine, version, say]);

  // ...and what arrives: a question, with who asked and what it would cost, or that it was refused. The first list
  // only seeds what is known, so opening the page on an old inbox is silent.
  useOnFresh(inbox.data, (item) => item.probe.id, (fresh) => { say(fresh.map(inboxAnnouncement).join(' ')); });

  async function openFile(blob: Blob & { name?: string }): Promise<void> {
    setReading(true);
    setFileError(undefined);
    try {
      await engine.loadFile(blob, policy.schemaId, policy.overrides);
    } catch (e) {
      setFileError(fileErrorText(e));
    } finally {
      setReading(false);
    }
  }

  async function accept(value: PolicyValue): Promise<void> {
    if (scope === undefined) return;
    await engine.setPolicy(value.schemaId, value.overrides);
    await forgeInvoke('gate.setPolicy', {
      scope,
      schemaId: value.schemaId,
      budgetBits: value.budgetBits,
      ...(Object.keys(value.overrides).length > 0 ? { labelOverrides: value.overrides } : {}),
    });
    setPolicy(value);
    setAccepted(true);
    // N5: remember the policy as the gate now holds it (it merges label changes), so a reload does not ask again.
    void forgeInvoke('gate.getPolicy', { scope }).then((held) => { rememberConsent(scope, held); }, () => undefined);
  }

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setOver(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped !== undefined) void openFile(dropped);
  };

  if (loading) return <div className="vl-app"><Loading /></div>;

  return (
    <Page title={t('tx.portal.title')}>
      <p className="vl-promise">{t('tx.portal.promise')}</p>
      {key === undefined ? (
        <Card title={t('tx.portal.nokey')}>
          <Field label={t('tx.set.ticket')}>
            <input type="text" onBlur={(e) => { if (e.target.value.trim() !== '') setKey(e.target.value.trim()); }} />
          </Field>
        </Card>
      ) : null}

      <Card title={t('tx.portal.drop')} id="file">
        <div
          className="vl-dropzone"
          data-over={over}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => { setOver(false); }}
          onDrop={onDrop}
        >
          {/* The native control is hidden: in the portal's narrow side column its "Choose File / No file chosen" text spilled out of
              the box and kept saying "No file chosen" after a file was loaded (live check 2026-12-18). The button is the control;
              the loaded file is named below, in the `tx.portal.file.meta` line. */}
          <div className="vl-row">
            <Button onClick={() => { picker.current?.click(); }}>{t('tx.portal.choose')}</Button>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".har,.json,.log,.txt,.csv,.ndjson,.jsonl,.xml,.xlsx"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen !== undefined) void openFile(chosen);
                e.target.value = '';
              }}
            />
          </div>
          <Muted>{t('tx.portal.drop.hint')}</Muted>
          <Muted>{t('tx.desk.portal.hint')}</Muted>
          {props.demo === true && props.sampleFile !== undefined ? (
            <div className="vl-row">
              <Button onClick={() => { void openFile(props.sampleFile?.() ?? new Blob([])); }}>{t('tx.demo.load')}</Button>
              <span className="vl-muted">{t('tx.demo.badge')}</span>
            </div>
          ) : null}
        </div>
        {reading ? <p role="status">{t('tx.portal.parsing')}</p> : null}
        {fileError === undefined ? null : <p role="alert" className="vl-error">{fileError}</p>}
        {file === undefined ? (
          <Muted>{t('tx.portal.file.waiting')}</Muted>
        ) : (
          <div>
            <p>
              <code className="vl-mono">
                {t('tx.portal.file.meta', { name: file.name, size: formatBytes(file.size), hash: shortHash(file.fileHash) })}
              </code>
            </p>
            <p>
              {t('tx.portal.summary', { n: file.summary.records, s: file.summary.secretValues, z: file.summary.sealedValues })}
            </p>
            <Muted>{t('tx.portal.summary.note')}</Muted>
            {props.demo === true ? <Muted>{t('tx.demo.preloaded')}</Muted> : null}
          </div>
        )}
      </Card>

      <Card title={t('tx.portal.policy.title')} id="policy">
        <PolicyForm
          key={restored === undefined ? 'new' : 'held'}
          {...(restored === undefined ? {} : { initial: restored })}
          saveLabel={t('tx.portal.accept')}
          onSave={accept}
          onChange={setPolicy}
        />
        <label className="vl-row">
          <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); }} />
          <span>{t('tx.portal.policy.auto')}</span>
        </label>
        {auto && !accepted ? <Muted>{t('tx.portal.policy.press')}</Muted> : null}
      </Card>

      {ticket.data === undefined ? null : (
        <BudgetMeter title={t('tx.panel.budget.ticket')} spent={ticket.data.spentBits} budget={ticket.data.budgetBits} />
      )}

      <Card title={t('tx.portal.inbox.title')} id="inbox">
        {inbox.error === undefined ? null : <ErrorNote message={inbox.error} />}
        {items.length === 0 ? <Empty>{scope === undefined ? t('tx.portal.nokey') : t('tx.portal.inbox.empty')}</Empty> : null}
        <ul className="vl-list">
          {items.map((item) => (
            <InboxRow
              key={item.probe.id}
              item={item}
              bound={partner}
              engine={engine}
              scope={scope}
              ready={file !== undefined}
              budget={ticket.data?.budgetBits ?? policy.budgetBits}
              overrides={policy.overrides}
              version={version}
              onDeclined={() => {
                say(t('tx.status.declined'));
                inbox.reload();
              }}
            />
          ))}
        </ul>
        <Muted>{t('tx.panel.step.tick', { t: TICK_MS / 1000 })}</Muted>
      </Card>

      <Suspense fallback={null}><TranscriptPanel partner={partner} scope={scope ?? ''} /></Suspense>
      <LiveRegion message={announcement} />
    </Page>
  );
}

/** Live check 3, N4: on a question refused because the request answers another partner, which partner that is. */
export function boundLine(item: InboxItem, bound: string | undefined): string | undefined {
  if (item.decision.kind !== 'refuse' || item.decision.rule !== 'wrong-partner' || bound === undefined) return undefined;
  return t('tx.portal.bound', { partner: partnerName(bound) });
}

function InboxRow(props: {
  item: InboxItem;
  /** The partner the request answers (`boundPartner`). */
  bound: string | undefined;
  engine: Engine;
  scope: string | undefined;
  ready: boolean;
  budget: number;
  overrides: PolicyValue['overrides'];
  version: number;
  /** The backend has recorded the decline; the probe leaves the inbox. */
  onDeclined: () => void;
}) {
  const { item, engine, scope } = props;
  const [declineFailed, setDeclineFailed] = useState(false);
  const textId = useId(); // names the question for the two buttons: "Decline" alone does not say which row
  const record = engine.statusOf(item.probe.id);
  const refused = item.decision.kind === 'refuse';
  const bound = boundLine(item, props.bound);
  const status: ProbeStatus = record?.status ?? inboxStatus(item);
  const derived = deriveAuto(item.probe.text, props.overrides);
  const answer =
    record?.value === undefined || !derived.ok ? undefined : formatAnswer(derived.typed.shape, record.value, derived.schema.dictionaries);
  const open = status === 'pending' && !refused;
  // The crossing animates only when the release happens while this row is on screen, never when a screen loads.
  const played = useChangeCount(status) > 0;

  /** The backend records the decline and tells the asker. If it cannot, the engine puts the row back to `pending`. */
  async function decline(): Promise<void> {
    setDeclineFailed(false);
    try {
      if (await engine.decline(item.probe.id)) props.onDeclined();
      else setDeclineFailed(true);
    } catch {
      setDeclineFailed(true);
    }
  }

  return (
    <li className="vl-item">
      <div className="vl-row">
        <strong>{t('tx.portal.probe.incoming', { partner: partnerName(item.probe.sender) })}</strong>
        <StatusLozenge status={status} />
      </div>
      <p className="vl-probe"><code className="vl-mono" id={textId}>{item.probe.text}</code></p>
      {item.decision.kind === 'refuse' ? (
        <div>
          <RefusalNote rule={item.decision.rule} detail={item.decision.detail} />
          {bound === undefined ? null : <Muted>{bound}</Muted>}
        </div>
      ) : (
        <div className="vl-row">
          <CostLozenge bits={item.decision.costBits} />
          <span>
            {item.decision.costBits === 0
              ? t('tx.portal.probe.free')
              : t('tx.portal.probe.cost', { c: item.decision.costBits, b: props.budget })}
          </span>
        </div>
      )}
      {status === 'released' ? <BoundaryCrossing play={played} /> : null}
      {answer === undefined ? null : <p className="vl-answer">{t('tx.insp.drawer.answer')}: <strong>{answer}</strong></p>}
      {open ? (
        <div className="vl-row">
          <Button appearance="primary" aria-describedby={textId} isDisabled={!props.ready || scope === undefined} onClick={() => { if (scope !== undefined) engine.submit(item, scope); }}>
            {t('tx.portal.approve')}
          </Button>
          <Button aria-describedby={textId} onClick={() => { void decline(); }}>{t('tx.portal.decline')}</Button>
          {props.ready ? null : <span className="vl-muted">{t('tx.portal.file.waiting')}</span>}
        </div>
      ) : null}
      {open ? <Muted>{t('tx.portal.decline.note')}</Muted> : null}
      {open && derived.ok && item.decision.kind === 'release' && item.decision.costBits > 0 ? (
        <Suspense fallback={null}>
          <CheaperForms
            text={item.probe.text}
            schema={derived.schema}
            partner={partnerName(item.probe.sender)}
            {...(scope === undefined ? {} : { ask: { probeId: item.probe.id, scope } })}
          />
        </Suspense>
      ) : null}
      {declineFailed ? <ErrorNote message={t('tx.portal.decline.failed')} /> : null}
    </li>
  );
}
