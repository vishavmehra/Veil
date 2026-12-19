// The vendor's issue panel: write or receive a question, send it, read the answers, watch the budget. The panel never
// sees the file. It sees the question's own text, how the gate would rule on it, and bounded answers (I-1).
import { AGENT_MAX_PROBES, PACK_SCHEMA_IDS, SCHEMAS, TICK_MS } from '@veil/core';
import type { AgentProviderName, AgentStandby } from '@veil/core';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { answerAnnouncement, draftAnnouncement, draftHeadline, noticeAnnouncement } from '../shared/a11y';
import { alreadySettled, announceSettled, answerLine, askerSpent, outcomeOf, receivedLine, requestedForm, sentStatus } from '../shared/asker-view';
import { forgeInvoke, RELATIONSHIP_SCOPE, ticketScope } from '../shared/bridge';
import { t } from '../shared/copy';
import { derive, deriveAuto } from '../shared/derive';
import { describeShape, modelLine, partnerName } from '../shared/format';
import { useAnnouncer, useDebounced, useOnFresh, usePoll, useTicketKey } from '../shared/hooks';
import { loadCrossings } from '../shared/received-bounds';
import { usePartners } from '../shared/partners';
import { askablePartners, rememberPartnerId, rememberSent, sentProbes } from '../shared/store';
import { BudgetMeter, Button, Card, CostLozenge, Empty, ErrorNote, Field, LabelLozenge, LiveRegion, Loading, Muted, Page, RefusalNote, StatusLozenge } from '../shared/ui';
import { DemoTools, DiagnosisBlock, EnglishBox, LessBox, prefetchReadBack, ReadBackLine, RequestedForm, TwinBox } from './lazy-parts';

export interface PanelProps {
  /** Given by the guided demo; otherwise read from the Forge context, or typed. */
  ticketKey?: string;
  demo?: boolean;
  /** The demo's partner: this site, over loopback. */
  partner?: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, ms); });

export function PanelApp(props: PanelProps) {
  const { key, setKey, loading } = useTicketKey(props.ticketKey);
  const scope = key === undefined ? undefined : ticketScope(key);

  const { partners: all, refresh: refreshPartners } = usePartners();
  const partners = askablePartners(all);
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const partner = props.partner ?? chosen ?? partners[0]?.id;
  const [manual, setManual] = useState('');

  const [text, setText] = useState('');
  const [schemaId, setSchemaId] = useState('har/1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [rejectedHere, setRejectedHere] = useState(false);
  const [sent, setSent] = useState(() => (scope === undefined ? [] : sentProbes(scope)));
  const [announcement, say] = useAnnouncer();
  useEffect(prefetchReadBack, []);

  const [agentLine, setAgentLine] = useState<string | undefined>(undefined);
  /** What `agent.next` sent when the agent stopped. Shown through `diagnosisView`, never as it is. */
  const [diagnosis, setDiagnosis] = useState<string | undefined>(undefined);
  /** The kind of file that run was over: its pack holds the causes the conclusion names, so a later change of kind must not re-read it. */
  const [diagnosisSchemaId, setDiagnosisSchemaId] = useState('har/1');
  /** Who was asked for the last suggestion. Unknown until the agent has answered once. */
  const [provider, setProvider] = useState<AgentProviderName | undefined>(undefined);
  /** A model that is set up and was not asked for the last suggestion (p0-model-provider). */
  const [standby, setStandby] = useState<AgentStandby | undefined>(undefined);
  const [agentBusy, setAgentBusy] = useState(false);
  const [keepGoing, setKeepGoing] = useState(false);
  const stop = useRef(false);

  const answers = usePoll(scope === undefined ? null : () => forgeInvoke('answers.list', { scope }), 2000, [scope]);
  const ticket = usePoll(
    scope === undefined || partner === undefined ? null : () => forgeInvoke('ledger.get', { partner, scope }),
    3000,
    [scope, partner],
  );
  const relationship = usePoll(
    partner === undefined ? null : () => forgeInvoke('ledger.get', { partner, scope: RELATIONSHIP_SCOPE }),
    5000,
    [partner],
  );

  const draft = useMemo(() => (text.trim() === '' ? undefined : derive(text, schemaId)), [text, schemaId]);
  const received = (answers.data ?? []).reduce((sum, a) => sum + a.costBits, 0);
  const answered = new Set((answers.data ?? []).map((a) => a.probeId));
  const waiting = sent.filter((p) => !answered.has(p.id));

  // What became of the questions with no answer: the customer's refusal reaches this site as a crossing, so read the
  // timeline while any of them is still undecided, and stop once each has a notice (a new question starts it again).
  const [decided, setDecided] = useState(true);
  const crossings = usePoll(
    partner === undefined || decided ? null : () => loadCrossings(forgeInvoke, partner),
    3000,
    [partner, decided],
  );
  const notices = crossings.data ?? [];
  const allDecided = waiting.every((p) => sentStatus(p, notices).kind !== 'waiting');
  if (allDecided !== decided) setDecided(allDecided);
  // Tell screen readers what arrives, with its cost (design-doc §21). The first list only seeds what is known: a screen
  // that opens on old answers does not read them out.
  useOnFresh(answers.data, (a) => a.probeId, (fresh) => { say(fresh.map(answerAnnouncement).join(' ')); });
  useOnFresh(crossings.data, (c) => String(c.n), (fresh) => {
    const lines = fresh.flatMap((c) => {
      const probe = c.kind === 'refusal' ? undefined : sent.find((p) => p.id === c.ref); // refusals: the effect below
      const line = probe === undefined ? undefined : noticeAnnouncement(probe, c);
      return line === undefined ? [] : [line];
    });
    if (lines.length > 0) say(lines.join(' '));
  });
  // A question that turns refused or withheld is said once, by its status. One asked on this screen is said even when its
  // notice came before the first read, so "Checking the question" does not stay in the live region (live check 3, N3).
  const asked = useRef(new Set<string>());
  const told = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (crossings.data === undefined) return;
    told.current ??= alreadySettled(waiting, crossings.data, asked.current);
    const said = announceSettled(waiting, crossings.data, told.current);
    if (said === undefined) return;
    for (const id of said.ids) told.current.add(id);
    say(said.text);
  }, [crossings.data]);
  // How the gate would rule on the draft, said once typing pauses; a region that spoke every keystroke would be unusable.
  const draftSpoken = useDebounced(draftAnnouncement(draft), 800);

  async function send(questionText: string, questionSchemaId: string): Promise<string | undefined> {
    if (partner === undefined || scope === undefined) return undefined;
    const { probeId } = await forgeInvoke('probe.send', { partner, text: questionText, schemaId: questionSchemaId, scope });
    asked.current.add(probeId);
    rememberSent(scope, { id: probeId, text: questionText, schemaId: questionSchemaId });
    setSent(sentProbes(scope));
    answers.reload();
    return probeId;
  }

  /** True when the question was sent; false when it was rejected before it left (the error is then shown). */
  async function sendDraft(questionText: string, questionSchemaId: string): Promise<boolean> {
    setBusy(true);
    setError(undefined);
    setRejectedHere(false);
    try {
      await send(questionText, questionSchemaId);
      say(t('tx.panel.step.checking'));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** A demo question meant to be refused. If this side rejects it before sending, say so: nothing crossed (demo step 1.8). */
  async function sendHostile(questionText: string): Promise<void> {
    const unreadable = !deriveAuto(questionText).ok; // the same check `probe.send` runs first
    if (!(await sendDraft(questionText, 'har/1')) && unreadable) setRejectedHere(true);
  }

  /**
   * Wait until the question is settled: its answer is listed, or the customer's notice says none is coming (refused or
   * withheld, B-17). Stops early if the user stops the agent. `agent.next` counts a refused question as used, so the next
   * one it names is a different question.
   */
  async function waitForAnswer(probe: { id: string; text: string }): Promise<void> {
    if (scope === undefined) return;
    while (!stop.current) {
      const list = await forgeInvoke('answers.list', { scope });
      const heard = partner === undefined || list.some((a) => a.probeId === probe.id)
        ? []
        : await loadCrossings(forgeInvoke, partner).catch(() => []); // a timeline that cannot be read yet is "no notice yet"
      if (outcomeOf(probe, list, heard) !== 'waiting') return;
      await sleep(1000);
    }
  }

  async function askAgent(): Promise<void> {
    if (scope === undefined || partner === undefined) return;
    setAgentBusy(true);
    setError(undefined);
    stop.current = false;
    const kind = schemaId; // the agent asks the question list written for this kind of file, for the whole run
    try {
      for (let i = 0; i < AGENT_MAX_PROBES && !stop.current; i += 1) {
        const next = await forgeInvoke('agent.next', { scope, schemaId: kind });
        setProvider(next.provider);
        setStandby(next.standby);
        if ('diagnosis' in next) {
          setAgentLine(undefined);
          setDiagnosis(next.diagnosis);
          setDiagnosisSchemaId(kind);
          const { diagnosisViewFor } = await import('../shared/diagnosis-view'); // the conclusion's words are not in the first download
          const view = diagnosisViewFor(next.diagnosis, answers.data ?? [], kind);
          say([view.headline, view.title].filter((s) => s !== '').join(' '));
          break;
        }
        setDiagnosis(undefined);
        setAgentLine(t('tx.panel.agent.sent', { q: next.probeText }));
        const id = await send(next.probeText, kind); // the pack's questions are written for exactly this schema
        if (!keepGoing || id === undefined) break;
        setAgentLine(t('tx.panel.agent.working'));
        await waitForAnswer({ id, text: next.probeText });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAgentBusy(false);
    }
  }

  function addManual(): void {
    const id = manual.trim();
    if (id === '') return;
    rememberPartnerId(id);
    refreshPartners();
    setChosen(id);
    setManual('');
  }

  if (loading) return <div className="vl-app"><Loading /></div>;

  return (
    <Page title={t('tx.panel.title')}>
      {props.demo === true ? <Muted>{t('tx.demo.badge')}</Muted> : null}

      {key === undefined ? (
        <Card title={t('tx.panel.nokey')}>
          <Field label={t('tx.set.ticket')}>
            <input type="text" onBlur={(e) => { if (e.target.value.trim() !== '') setKey(e.target.value.trim()); }} />
          </Field>
        </Card>
      ) : null}

      <Card title={t('tx.panel.partner')} id="partner">
        {partners.length === 0 && props.partner === undefined ? <Muted>{t('tx.panel.partner.none')}</Muted> : null}
        {props.partner !== undefined ? (
          <Muted>{t('tx.demo.partner.self')}</Muted>
        ) : (
          <>
            {partners.length === 0 ? null : (
              <Field label={t('tx.panel.partner')}>
                <select value={partner ?? ''} onChange={(e) => { setChosen(e.target.value); }}>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>{partnerName(p.id, partners)}</option>
                  ))}
                </select>
              </Field>
            )}
            <div className="vl-row">
              <Field label={t('tx.panel.partner.manual')}>
                <input type="text" value={manual} onChange={(e) => { setManual(e.target.value); }} />
              </Field>
              <Button onClick={addManual}>{t('tx.pair.manual')}</Button>
            </div>
          </>
        )}
      </Card>

      <div className="vl-two">
        {ticket.data === undefined ? null : (
          <BudgetMeter title={t('tx.panel.budget.ticket')} spent={askerSpent(ticket.data.spentBits, received)} budget={ticket.data.budgetBits} />
        )}
        {/* ponytail: on a site that only asks, this counts the answers of this ticket; sum the asker's answer rows of the
            partner's timeline when one asker works several tickets with one partner. */}
        {relationship.data === undefined ? null : (
          <BudgetMeter title={t('tx.panel.budget.relationship')} spent={askerSpent(relationship.data.spentBits, received)} budget={relationship.data.budgetBits} />
        )}
      </div>
      <Muted>{receivedLine(received)}</Muted>

      <Card title={t('tx.panel.run-agent')} id="agent">
        {provider === undefined ? null : <p className="vl-muted">{modelLine(provider, standby)}</p>}
        <Muted>{PACK_SCHEMA_IDS.includes(schemaId) ? t('tx.desk.agent.kind', { kind: schemaId }) : t('tx.desk.agent.none', { kind: schemaId })}</Muted>
        <div className="vl-row">
          <Button appearance="primary" isDisabled={agentBusy || partner === undefined || scope === undefined || !PACK_SCHEMA_IDS.includes(schemaId)} onClick={() => { void askAgent(); }}>
            {t('tx.panel.agent.next')}
          </Button>
          {agentBusy && keepGoing ? <Button onClick={() => { stop.current = true; }}>{t('tx.common.cancel')}</Button> : null}
        </div>
        <label className="vl-row">
          <input type="checkbox" checked={keepGoing} onChange={(e) => { setKeepGoing(e.target.checked); }} />
          <span>{t('tx.panel.agent.auto')}</span>
        </label>
        {agentLine === undefined ? null : <p role="status">{agentLine}</p>}
        {diagnosis === undefined ? null : <Suspense fallback={null}><DiagnosisBlock raw={diagnosis} answers={answers.data ?? []} schemaId={diagnosisSchemaId} /></Suspense>}
      </Card>

      <Card title={t('tx.panel.write-probe')} id="compose">
        <Field label={t('tx.panel.schema')}>
          <select value={schemaId} onChange={(e) => { setSchemaId(e.target.value); }}>
            {Object.keys(SCHEMAS).map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </Field>
        <Suspense fallback={null}><EnglishBox schemaId={schemaId} onDraft={setText} /></Suspense>
        <textarea
          className="vl-mono"
          rows={3}
          value={text}
          placeholder={t('tx.panel.compose.placeholder')}
          aria-label={t('tx.panel.write-probe')}
          onChange={(e) => { setText(e.target.value); }}
        />
        <div>
          {draft === undefined ? (
            <Muted>{t('tx.panel.draft.empty')}</Muted>
          ) : draft.ok ? (
            <div>
              <p>{t(draftHeadline(draft))}</p>
              <div className="vl-row">
                <span>{t('tx.panel.draft.label')}</span> <LabelLozenge label={draft.typed.resultLabel} />
                <span>{t('tx.panel.draft.cost')}</span> <CostLozenge bits={draft.decision.kind === 'release' ? draft.decision.costBits : 0} />
              </div>
              <p className="vl-muted">{t('tx.panel.draft.shape')}: {describeShape(draft.typed.shape)}</p>
              <Suspense fallback={null}><ReadBackLine ast={draft.typed.ast} /></Suspense>
              {draft.decision.kind === 'refuse' ? <RefusalNote rule={draft.decision.rule} detail={draft.decision.detail} /> : null}
            </div>
          ) : (
            <div>
              <p>{t('tx.panel.draft.refused')}</p>
              <RefusalNote rule={draft.rule} detail={draft.detail} />
            </div>
          )}
        </div>
        <Suspense fallback={null}>
          <LessBox text={text} schemaId={schemaId} onUse={setText} />
          <TwinBox text={text} schemaId={schemaId} />
        </Suspense>
        <div className="vl-row">
          <Button
            appearance="primary"
            isDisabled={busy || partner === undefined || scope === undefined || text.trim() === ''}
            onClick={() => { void sendDraft(text, schemaId).then((ok) => { if (ok) setText(''); }); }}
          >
            {busy ? t('tx.panel.sending') : t('tx.panel.send')}
          </Button>
        </div>
        {error === undefined ? null : <ErrorNote message={error} />}
        {props.demo === true ? (
          <Suspense fallback={null}>
            <DemoTools
              disabled={busy || partner === undefined}
              rejectedHere={rejectedHere}
              onHostile={(q) => { void sendHostile(q); }}
              onAsk={(q) => { void sendDraft(q, 'har/1'); }}
            />
          </Suspense>
        ) : null}
      </Card>

      <Card title={t('tx.panel.answers.title')} id="answers">
        {answers.error === undefined ? null : <ErrorNote message={answers.error} />}
        {(answers.data ?? []).length === 0 && waiting.length === 0 ? <Empty>{t('tx.panel.answers.empty')}</Empty> : null}
        <ul className="vl-list">
          {waiting.map((p) => {
            const status = sentStatus(p, notices);
            const asked = requestedForm(p.id, notices); // least-disclosure request from the data owner, if one came
            return (
              <li className="vl-item" key={p.id} data-status={status.kind}>
                <code className="vl-mono vl-probe">{p.text}</code>
                {status.kind === 'refused' ? <RefusalNote rule={status.rule} detail="" /> : null}
                {status.kind === 'withheld' ? <div className="vl-row"><StatusLozenge status="withheld" /></div> : null}
                {status.kind === 'withheld' || (status.kind === 'refused' && status.rule === 'budget-exceeded') ? (
                  <Suspense fallback={null}>
                    <LessBox
                      text={p.text}
                      schemaId={p.schemaId}
                      note={t(status.kind === 'withheld' ? 'tx.less.after.withheld' : 'tx.less.after.budget')}
                      onUse={setText}
                    />
                  </Suspense>
                ) : null}
                {asked === undefined ? null : (
                  <Suspense fallback={null}><RequestedForm form={asked} onUse={setText} /></Suspense>
                )}
                {status.kind === 'waiting' ? (
                  <Muted>{t('tx.panel.step.evaluating')}. {t('tx.panel.step.tick', { t: TICK_MS / 1000 })}</Muted>
                ) : null}
              </li>
            );
          })}
          {(answers.data ?? []).map((a) => (
            <li className="vl-item" key={a.probeId}>
              <code className="vl-mono vl-probe">{a.probeText}</code>
              <p className="vl-answer"><strong>{answerLine(a)}</strong></p>
              <div className="vl-row"><CostLozenge bits={a.costBits} /></div>
            </li>
          ))}
        </ul>
      </Card>
      <LiveRegion message={announcement} />
      <LiveRegion message={draftSpoken} />
    </Page>
  );
}
