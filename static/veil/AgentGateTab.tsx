// Agent Gate over Jira and Confluence (P2). An outside agent asks typed questions about this site's issues or pages; this page,
// signed in as the data owner, reads them in the browser, answers the questions that passed the gate, and shows the budget
// and the transcript. The backend only gates and relays: nothing about an issue or a page goes through `invoke` (I-1). Same
// flow as the file portal, with the owner's own Jira or Confluence as the source instead of a dropped file.
//
// The source picker is outside the keyed session below, so choosing a source keeps focus on the picker while everything
// under it starts fresh. Each source has its own engine (made when first shown, kept after): the engine re-reads its open
// file with the parser of whichever schema it is given, so one engine must never be handed both.
import { TICK_MS } from '@veil/core';
import type { InboxItem } from '@veil/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { itemsFor, readSourceSnapshot, snapshotName, SOURCE_IDS, SOURCES } from '../shared/agent-gate-source';
import type { SourceId } from '../shared/agent-gate-source';
import { forgeInvoke, ticketScope } from '../shared/bridge';
import { isSpaceId } from '../shared/confluence-source';
import { forgeRequestConfluence } from '../shared/confluence-read';
import { t } from '../shared/copy';
import { boundPartner, derive, inboxStatus, isDue } from '../shared/derive';
import { createEngine, createWorkerEvaluator, EngineError } from '../shared/engine';
import type { Engine, ProbeStatus } from '../shared/engine';
import { formatAnswer, formatCost, partnerName } from '../shared/format';
import { useEngine, usePoll } from '../shared/hooks';
import { TrackerReadError } from '../shared/jira-source';
import { forgeRequestJira } from '../shared/jira-read';
import { DEFAULT_POLICY, PolicyForm } from '../shared/PolicyForm';
import type { PolicyValue } from '../shared/PolicyForm';
import { isIssueKey } from '../shared/scope';
import { loadPolicy } from '../shared/site-reads';
import type { LoadedPolicy } from '../shared/site-reads';
import { TranscriptPanel } from '../shared/TranscriptPanel';
import { BudgetMeter, Button, Card, CostLozenge, Empty, ErrorNote, Field, LiveRegion, Muted, RefusalNote, StatusLozenge } from '../shared/ui';

type Words = (typeof SOURCES)[SourceId];

function readErrorText(words: Words, e: unknown): string {
  if (e instanceof EngineError && e.code === 'too-large') return t(words.tooLarge);
  if (e instanceof TrackerReadError) return t(e.code === 'denied' ? words.denied : e.code === 'bad-key' ? 'tx.ag.read.badkey' : words.failed);
  return t(words.failed);
}

/** The source the owner asked about, or `undefined` for a value that is not one (a picker value can only be one of them). */
const sourceOf = (value: string): SourceId | undefined => SOURCE_IDS.find((id) => id === value);

export function AgentGateTab() {
  const [source, setSource] = useState<SourceId>('jira');
  // ponytail: engines are kept per source for the life of this tab and never terminated (the Worker has no dispose, as before);
  // at most two. Revisit if more sources are added.
  const engines = useRef<Partial<Record<SourceId, Engine>>>({});
  const engine = (engines.current[source] ??= createEngine({ invoke: forgeInvoke, evaluator: createWorkerEvaluator() }));
  return (
    <div>
      <Field label={t('tx.ag.source.label')}>
        <select value={source} onChange={(e) => { setSource(sourceOf(e.target.value) ?? 'jira'); }}>
          {SOURCE_IDS.map((id) => (
            <option key={id} value={id}>{t(SOURCES[id].pick)}</option>
          ))}
        </select>
      </Field>
      <AgentGateSession key={source} source={source} engine={engine} />
    </div>
  );
}

/** One source's session: read, policy, questions. Exported so a test can draw either source without a browser. */
export function AgentGateSession(props: { source: SourceId; engine: Engine }) {
  const { source, engine } = props;
  const words = SOURCES[source];
  const schemaId = words.schemaId;
  const start: PolicyValue = { ...DEFAULT_POLICY, schemaId };
  const version = useEngine(engine);
  const [key, setKey] = useState('');
  const anchor = key.trim();
  const scope = isIssueKey(anchor) ? ticketScope(anchor) : undefined;

  const [space, setSpace] = useState('');
  const spaceText = source === 'confluence' ? space.trim() : '';
  const spaceOk = source !== 'confluence' || spaceText === '' || isSpaceId(spaceText);

  const [policy, setPolicy] = useState<PolicyValue>(start);
  const [saved, setSaved] = useState<(LoadedPolicy & { scope: string }) | undefined>(undefined);
  const [accepted, setAccepted] = useState(false);
  const [auto, setAuto] = useState(true);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | undefined>(undefined);
  const [truncated, setTruncated] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  // The policy this request already has, so the form starts from it. A response for a key that has since changed is dropped.
  useEffect(() => {
    setSaved(undefined);
    if (scope === undefined) return;
    let alive = true;
    loadPolicy(forgeInvoke, scope).then(
      (p) => { if (alive) setSaved({ ...p, scope }); },
      () => undefined,
    );
    return () => { alive = false; };
  }, [scope]);

  const inbox = usePoll(scope === undefined ? null : () => forgeInvoke('probe.inbox', { scope, settled: true }), 2000, [scope]); // live-check bug 9
  const partner = boundPartner(inbox.data ?? []); // SEC-02: the request is bound to the first partner that asked, whatever it asked about
  const items: InboxItem[] = useMemo(() => itemsFor(inbox.data ?? [], schemaId), [inbox.data, schemaId]);
  const ticket = usePoll(
    scope === undefined || partner === undefined ? null : () => forgeInvoke('ledger.get', { partner, scope }),
    3000,
    [scope, partner],
  );
  // Rows count only if they were read for the ticket (and space) on screen now: after the key is edited, the page asks again.
  const held = engine.file();
  const file = held !== undefined && held.name === snapshotName(source, anchor, spaceText) ? held : undefined;

  // With the owner's standing consent for this session, probes the gate released are answered as they arrive.
  useEffect(() => {
    if (!accepted || !auto || scope === undefined || file === undefined) return;
    for (const item of items) {
      if (isDue(item, partner) && engine.statusOf(item.probe.id) === undefined) engine.submit(item, scope);
    }
  }, [items, partner, accepted, auto, scope, engine, file, version]);

  async function readData(): Promise<void> {
    setReading(true);
    setReadError(undefined);
    try {
      const snapshot = await readSourceSnapshot(source, {
        anchor,
        space: spaceText,
        now: Date.now,
        jira: forgeRequestJira,
        confluence: forgeRequestConfluence,
      });
      const blob = Object.assign(new Blob([snapshot.text]), { name: snapshotName(source, anchor, spaceText) });
      await engine.loadFile(blob, schemaId, policy.overrides);
      setTruncated(snapshot.truncated);
    } catch (e) {
      setReadError(readErrorText(words, e));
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
  }

  const initial = saved !== undefined && saved.saved && saved.value.schemaId === schemaId ? saved.value : start;

  return (
    <div>
      <h2>{t(words.title)}</h2>
      <p className="vl-promise">{t(words.promise)}</p>

      <Card title={t(words.anchorTitle)} id="ag-issues">
        <Field label={t(words.anchorLabel)}>
          <input type="text" value={key} onChange={(e) => { setKey(e.target.value); }} />
        </Field>
        {source === 'confluence' ? (
          <div>
            <Field label={t('tx.ag.cf.space.label')}>
              <input type="text" inputMode="numeric" autoComplete="off" value={space} onChange={(e) => { setSpace(e.target.value); }} />
            </Field>
            <Muted>{t('tx.ag.cf.space.note')}</Muted>
            {spaceOk ? null : <p role="alert" className="vl-error">{t('tx.ag.cf.space.bad')}</p>}
          </div>
        ) : null}
        <Muted>{t(words.anchorNote)}</Muted>
        <Button appearance="primary" isDisabled={scope === undefined || reading || !spaceOk} onClick={() => { void readData(); }}>
          {t(words.read)}
        </Button>
        {reading ? <p role="status">{t(words.reading)}</p> : null}
        {readError === undefined ? null : <p role="alert" className="vl-error">{readError}</p>}
        {file === undefined ? (
          <Muted>{t(words.waiting)}</Muted>
        ) : (
          <div>
            <p>{t(words.summary, { n: file.summary.records, s: file.summary.secretValues, z: file.summary.sealedValues })}</p>
            {truncated ? <Muted>{t(words.truncated, { n: file.summary.records })}</Muted> : null}
            <Muted>{t('tx.portal.summary.note')}</Muted>
          </div>
        )}
      </Card>

      <Card title={t('tx.ag.policy.title')} id="ag-policy">
        <Muted>{t(words.labels)}</Muted>
        <PolicyForm
          key={saved?.scope ?? 'none'}
          schemaIds={[schemaId]}
          initial={initial}
          saveLabel={t('tx.ag.accept')}
          onSave={accept}
          onChange={setPolicy}
        />
        <label className="vl-row">
          <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); }} />
          <span>{t('tx.ag.auto')}</span>
        </label>
      </Card>

      {ticket.data === undefined ? null : (
        <BudgetMeter title={t('tx.panel.budget.ticket')} spent={ticket.data.spentBits} budget={ticket.data.budgetBits} />
      )}

      <Card title={t('tx.ag.inbox.title')} id="ag-inbox">
        {inbox.error === undefined ? null : <ErrorNote message={inbox.error} />}
        {items.length === 0 ? <Empty>{scope === undefined ? t('tx.ag.read.badkey') : t('tx.ag.inbox.empty')}</Empty> : null}
        <ul className="vl-list">
          {items.map((item) => (
            <QuestionRow
              key={item.probe.id}
              item={item}
              words={words}
              engine={engine}
              scope={scope}
              ready={file !== undefined}
              auto={accepted && auto}
              budget={ticket.data?.budgetBits ?? policy.budgetBits}
              overrides={policy.overrides}
              version={version}
              onDeclined={() => {
                setAnnouncement(t('tx.status.declined'));
                inbox.reload();
              }}
            />
          ))}
        </ul>
        <Muted>{t('tx.panel.step.tick', { t: TICK_MS / 1000 })}</Muted>
      </Card>

      <TranscriptPanel partner={partner} scope={scope ?? ''} />
      <LiveRegion message={announcement} />
    </div>
  );
}

function QuestionRow(props: {
  item: InboxItem;
  words: Words;
  engine: Engine;
  scope: string | undefined;
  ready: boolean;
  auto: boolean;
  budget: number;
  overrides: PolicyValue['overrides'];
  version: number;
  onDeclined: () => void;
}) {
  const { item, engine, scope } = props;
  const [declineFailed, setDeclineFailed] = useState(false);
  const record = engine.statusOf(item.probe.id);
  const refused = item.decision.kind === 'refuse';
  const status: ProbeStatus = record?.status ?? inboxStatus(item);
  // This list only ever holds questions about its own source, so the question is explained with that schema, never guessed.
  const derived = derive(item.probe.text, props.words.schemaId, props.overrides);
  const answer = record?.value === undefined || !derived.ok ? undefined : formatAnswer(derived.typed.shape, record.value, derived.schema.dictionaries);
  const open = status === 'pending' && !refused;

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
      <p className="vl-probe"><code className="vl-mono">{item.probe.text}</code></p>
      {item.decision.kind === 'refuse' ? (
        <RefusalNote rule={item.decision.rule} detail={item.decision.detail} />
      ) : (
        <div className="vl-row">
          <CostLozenge bits={item.decision.costBits} />
          <span>{item.decision.costBits === 0 ? t('tx.portal.probe.free') : t('tx.portal.probe.cost', { c: item.decision.costBits, b: props.budget })}</span>
        </div>
      )}
      {answer === undefined ? null : <p className="vl-answer">{t('tx.insp.drawer.answer')}: <strong>{answer}</strong> ({formatCost(record?.costBits ?? 0)})</p>}
      {open ? (
        <div className="vl-row">
          <Button appearance="primary" isDisabled={!props.ready || scope === undefined} onClick={() => { if (scope !== undefined) engine.submit(item, scope); }}>
            {t('tx.portal.approve')}
          </Button>
          <Button onClick={() => { void decline(); }}>{t('tx.portal.decline')}</Button>
          <span className="vl-muted">{props.ready ? (props.auto ? '' : t('tx.ag.inbox.needs-policy')) : t(props.words.needsRead)}</span>
        </div>
      ) : null}
      {open ? <Muted>{t('tx.portal.decline.note')}</Muted> : null}
      {declineFailed ? <ErrorNote message={t('tx.portal.decline.failed')} /> : null}
    </li>
  );
}
