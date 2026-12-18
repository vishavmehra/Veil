// Verified dates (design-doc §12, flow.md §6). Requester: ask a partner for a date. Supplier: read the plan here, build
// the check on this device, send it. The supplier's plan stays on this device; only the check and the date step leave.
import { BOUND_CIRCUIT, LADDER_DAYS } from '@veil/core';
import { useEffect, useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import { formatTime, partnerName } from '../shared/format';
import { usePoll } from '../shared/hooks';
import { isLocked, lockedFeatureOf, useLicence } from '../shared/licence';
import { PROVER_ASSETS } from '../shared/prover-config';
import { proveInBrowser } from '../shared/prover';
import { receivedCompletionLine, sentCompletionLine } from '../shared/completion-text';
import { boundStatement, isOverdue, loadCrossings, receivedBounds, receivedProofIds, upstreamLines } from '../shared/received-bounds';
import { sendVerifiedDate } from '../shared/schedule-flow';
import type { FlowResult, FlowStep } from '../shared/schedule-flow';
import { loadPartnerList, refreshDueOf, sentBoundsOf } from '../shared/site-reads';
import { Button, Card, ErrorNote, Field, Muted, PaidPlanNotice, Titled } from '../shared/ui';
import { DateFileDownload } from './DateFileDownload';
import { PartnerPicker, usePartners } from './PartnerPicker';
import { StaffingPreview } from './StaffingPreview';
import { WhatIf } from './WhatIf';

const STEP_TEXT: Record<FlowStep, CopyId> = {
  snapshot: 'tx.bound.step.snapshot',
  planning: 'tx.bound.step.planning',
  proving: 'tx.bound.step.proving',
  submitting: 'tx.bound.step.submitting',
};

const LARGEST_STEP = LADDER_DAYS[LADDER_DAYS.length - 1] ?? 0;

function resultText(result: FlowResult, name: string): string {
  switch (result.kind) {
    case 'sent':
      return `${t('tx.bound.sent.value', { b: result.boundDays })} ${t('tx.bound.step.sent', { partner: name })}`;
    case 'unchanged':
      return t('tx.bound.unchanged', { b: result.boundDays });
    case 'beyond':
      return t('tx.bound.notsent.beyond', { max: LARGEST_STEP });
    case 'plan-error':
      return t('tx.bound.notsent.plan', { why: result.error });
    case 'locked':
      return t('tx.plan.needed');
    case 'failed':
      return t('tx.bound.failed');
    default: {
      const unreachable: never = result;
      return String(unreachable);
    }
  }
}

export function ScheduleTab() {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // From the partner list, not read once from the browser's memory: a fresh browser has none until the list has loaded (B-18).
  const { partners } = usePartners();
  const partner = chosen ?? partners[0]?.id;

  // Requester side
  const [issueKey, setIssueKey] = useState('');
  const [milestoneRef, setMilestoneRef] = useState('');
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  // Paid feature (P2 billing). The browser's reading of the licence only decides what to offer; when the backend refuses a
  // call it is the backend that decided, and the same notice shows. Receiving dates stays free, so that card is never hidden.
  const licence = useLicence();
  const [refused, setRefused] = useState(false);
  const locked = refused || isLocked('commitments', licence);

  // Supplier side
  const [milestone, setMilestone] = useState('');
  const [step, setStep] = useState<FlowStep | undefined>(undefined);
  const [result, setResult] = useState<FlowResult | undefined>(undefined);
  const running = step !== undefined;

  // Verified dates this site holds from the chosen partner (the customer's view of the result).
  const received = usePoll(
    partner === undefined
      ? null
      : async () => {
          const rows = await loadCrossings(forgeInvoke, partner);
          return { bounds: receivedBounds(rows), proofs: receivedProofIds(rows) };
        },
    4000,
    [partner],
  );
  const bounds = received.data?.bounds ?? [];

  // What this site sent the chosen partner, and which of it the daily check marked "refresh due" (P1 slip propagation).
  const sites = usePoll(() => loadPartnerList(forgeInvoke), 5000, []);
  const sent = partner === undefined || sites.data === undefined ? [] : sentBoundsOf(sites.data, partner);
  const due = partner === undefined || sites.data === undefined ? [] : refreshDueOf(sites.data, partner);
  const last = sent.find((b) => b.milestone === milestone.trim());
  const firstDue = due[0]?.milestone;
  // A refresh is due and the box is empty: fill in the milestone, so sending it is one press.
  useEffect(() => {
    if (firstDue !== undefined) setMilestone((m) => (m === '' ? firstDue : m));
  }, [firstDue]);

  async function request(): Promise<void> {
    if (partner === undefined) return;
    setError(undefined);
    setRequested(false);
    try {
      await forgeInvoke('schedule.request', { partner, issueKey: issueKey.trim(), milestoneRef: milestoneRef.trim() });
      setRequested(true);
    } catch (e) {
      if (lockedFeatureOf(e) === 'commitments') setRefused(true);
      else setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function start(): Promise<void> {
    if (partner === undefined) return;
    setResult(undefined);
    setStep('snapshot');
    const outcome = await sendVerifiedDate(
      forgeInvoke,
      proveInBrowser,
      partner,
      milestone.trim(),
      setStep,
      last === undefined ? undefined : { snapshotId: last.snapshotId, days: last.days },
    );
    setStep(undefined);
    if (outcome.kind === 'locked') setRefused(true); // the backend refused: show the notice in place of the cards
    setResult(outcome);
    sites.reload();
    received.reload();
  }

  const name = partnerName(partner, partners);

  return (
    <Titled title={t('tx.bound.title')}>
      <Card title={t('tx.bound.partner')} id="sch-partner">
        <PartnerPicker value={chosen} onChange={setChosen} />
      </Card>

      {locked ? (
        <PaidPlanNotice>{t('tx.plan.commitments')}</PaidPlanNotice>
      ) : (
        <Card title={t('tx.bound.requester.title')} id="sch-request">
          <p>{t('tx.bound.request', { partner: name })}</p>
          <Field label={t('tx.bound.issue')}>
            <input type="text" value={issueKey} onChange={(e) => { setIssueKey(e.target.value); }} />
          </Field>
          <Field label={t('tx.bound.milestone')}>
            <input type="text" value={milestoneRef} onChange={(e) => { setMilestoneRef(e.target.value); }} />
          </Field>
          <Button
            appearance="primary"
            isDisabled={partner === undefined || issueKey.trim() === '' || milestoneRef.trim() === ''}
            onClick={() => { void request(); }}
          >
            {t('tx.bound.request', { partner: name })}
          </Button>
          {requested ? <p role="status">{t('tx.bound.requested', { partner: name })}</p> : null}
          {error === undefined ? null : <ErrorNote message={error} />}
        </Card>
      )}

      <Card title={t('tx.bound.received.title')} id="sch-received">
        {received.error === undefined ? null : <ErrorNote message={t('tx.insp.error', { reason: received.error })} />}
        {bounds.length === 0 ? (
          // A timeline that could not be read in full says so above; "none has arrived" would be a claim about rows not read (RV-07).
          received.error === undefined ? <Muted>{t('tx.bound.received.none')}</Muted> : null
        ) : (
          <ul className="vl-list">
            {bounds.map((b) => (
              <li key={b.milestoneRef}>
                {b.issueKey}: <strong>{t('tx.bound.verified', { b: b.days, when: formatTime(b.at) })}</strong>
                {/* P1 item 3: what this date shows, by the circuit its proof was made for (a row without one is parallel). */}
                {boundStatement(b.circuit ?? 'parallel').map((line) => <Muted key={line}>{line}</Muted>)}
                {upstreamLines(b, name).map((line, i) => (i === 0 ? <p key={line}>{line}</p> : <Muted key={line}>{line}</Muted>))}
                {receivedCompletionLine(b) === undefined ? null : <p>{receivedCompletionLine(b)}</p>}
                {isOverdue(b.at, Date.now()) ? (
                  <Muted>{t('tx.bound.aged', { when: formatTime(b.at), partner: name, cadence: t('tx.bound.cadence.daily') })}</Muted>
                ) : null}
                {partner === undefined ? null : (
                  <DateFileDownload partner={partner} proofId={received.data?.proofs.get(b.milestoneRef)} issueKey={b.issueKey} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {locked ? null : (
        <>
          <Card title={t('tx.bound.supplier.title')} id="sch-send">
            {due.length === 0 ? null : <p role="status">{t('tx.bound.supplier.pending')}</p>}
            <Field label={t('tx.bound.milestone')}>
              <input type="text" value={milestone} onChange={(e) => { setMilestone(e.target.value); }} />
            </Field>
            <Button appearance="primary" isDisabled={running || partner === undefined || milestone.trim() === ''} onClick={() => { void start(); }}>
              {t('tx.bound.start')}
            </Button>
            <p role="status">{step === undefined ? '' : t(STEP_TEXT[step])}</p>
            {result === undefined || partner === undefined ? null : <p role="status"><strong>{resultText(result, name)}</strong></p>}
            {last === undefined || sentCompletionLine(last, name) === undefined ? null : <p>{sentCompletionLine(last, name)}</p>}
            <Muted>{t('tx.bound.assets', { url: PROVER_ASSETS.zkeyUrl })}</Muted>
          </Card>

          <StaffingPreview milestone={milestone} />
        </>
      )}

      <WhatIf milestone={milestone} />

      <Card title={t('tx.bound.what.title')} id="sch-what">
        <ul className="vl-list">
          <li>{t('tx.bound.means', { partner: name })}</li>
          {/* The dates this site sends; each received date above carries its own lines. */}
          {boundStatement(BOUND_CIRCUIT).map((line) => <li key={line}>{line}</li>)}
          <li>{t('tx.bound.cadence', { cadence: t('tx.bound.cadence.daily') })}</li>
          <li>{t('tx.bound.ladder', { ladder: LADDER_DAYS.join(', ') })}</li>
          <li>{t('tx.bound.setup')}</li>
        </ul>
      </Card>
    </Titled>
  );
}
