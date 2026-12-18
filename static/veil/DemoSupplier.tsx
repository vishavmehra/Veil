// The demo's supplier side (demo-script scenes 2 and 3), on the same site as the customer (D-51). Everything here is the
// product's own flow: the customer's request, the supplier's plan read from Jira, the check built in this browser, the
// date sent through the same envelope and gate, verified, noted on the ticket and listed in the Inspector. Only the labels
// say "Demo". The one thing the page cannot do is write to Jira, so the plan change in scene 3 is made there.
import Lozenge from '@atlaskit/lozenge';
import type { OrgId } from '@veil/core';
import { useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import { DEMO_MILESTONE_KEY, slipInstruction } from '../shared/demo';
import { boundHistory, boundNow, flowResultText, flowStepText } from '../shared/demo-supplier';
import { formatTime } from '../shared/format';
import { usePoll } from '../shared/hooks';
import { proveInBrowser } from '../shared/prover';
import { boundStatement, isOverdue, loadCrossings, receivedBounds } from '../shared/received-bounds';
import { sendVerifiedDate } from '../shared/schedule-flow';
import { loadPartnerList, sentBoundsOf } from '../shared/site-reads';
import type { FlowResult, FlowStep, LastSent } from '../shared/schedule-flow';
import { Button, ErrorNote, Field, Muted } from '../shared/ui';

export function DemoSupplier(props: { self: OrgId; ticket: string }) {
  const { self, ticket } = props;
  const [milestone, setMilestone] = useState(DEMO_MILESTONE_KEY);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [step, setStep] = useState<FlowStep | undefined>(undefined);
  const [result, setResult] = useState<FlowResult | undefined>(undefined);
  const running = step !== undefined;
  const name = t('tx.demo.loopback.name');

  // What this site received and verified for this request: read from the Inspector's own timeline (D-40).
  const received = usePoll(
    async () => {
      const rows = await loadCrossings(forgeInvoke, self);
      const newest = receivedBounds(rows).find((b) => b.issueKey === ticket);
      return { history: boundHistory(rows, ticket), at: newest?.at, circuit: newest?.circuit };
    },
    3000,
    [self, ticket],
  );
  const latest = boundNow(received.data?.history ?? []);

  /**
   * The supplier's own record of what it sent: what the daily check compares with, and what both buttons below do too. Read
   * when a button is pressed, not from a timer: a press just after a send must see that send, or it would prove and charge
   * the same date again.
   */
  async function lastSent(): Promise<LastSent | undefined> {
    const found = sentBoundsOf(await loadPartnerList(forgeInvoke), self).find((b) => b.milestone === milestone.trim());
    return found === undefined ? undefined : { snapshotId: found.snapshotId, days: found.days };
  }

  async function ask(): Promise<void> {
    setError(undefined);
    setRequested(false);
    try {
      await forgeInvoke('schedule.request', { partner: self, issueKey: ticket, milestoneRef: milestone.trim() });
      setRequested(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function send(): Promise<void> {
    setResult(undefined);
    setError(undefined);
    setStep('snapshot');
    let last: LastSent | undefined;
    try {
      last = await lastSent();
    } catch (e) {
      setStep(undefined);
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    const outcome = await sendVerifiedDate(forgeInvoke, proveInBrowser, self, milestone.trim(), setStep, last);
    setStep(undefined);
    setResult(outcome);
    received.reload();
  }

  return (
    <div>
      <div className="vl-row">
        <Lozenge appearance="information">{t('tx.demo.badge')}</Lozenge>
        <span className="vl-muted">{t('tx.demo.plan')}</span>
      </div>
      <Field label={t('tx.bound.milestone')}>
        <input type="text" value={milestone} onChange={(e) => { setMilestone(e.target.value); }} />
      </Field>

      <div className="vl-row">
        <Button
          isDisabled={running || milestone.trim() === ''}
          onClick={() => { void ask(); }}
        >
          {t('tx.bound.request', { partner: name })}
        </Button>
        <Button
          appearance="primary"
          isDisabled={running || milestone.trim() === ''}
          onClick={() => { void send(); }}
        >
          {t('tx.bound.start')}
        </Button>
      </div>
      {requested ? <p role="status">{t('tx.bound.requested', { partner: name })}</p> : null}
      <p role="status">{step === undefined ? '' : flowStepText(step)}</p>
      {result === undefined ? null : <p role="status"><strong>{flowResultText(result)}</strong></p>}
      {result?.kind === 'failed' ? <Muted>{t('tx.demo.supplier.failed')}</Muted> : null}
      {error === undefined ? null : <ErrorNote message={error} />}

      {received.error === undefined ? null : <ErrorNote message={t('tx.insp.error', { reason: received.error })} />}
      {latest === undefined ? (
        <Muted>{t('tx.bound.received.none')}</Muted>
      ) : (
        <div>
          <p>
            <strong>{t('tx.bound.verified', { b: latest.now, when: formatTime(received.data?.at ?? '') })}</strong>
          </p>
          {latest.was === undefined ? null : <p role="status">{t('tx.bound.changed', { b: latest.now, old: latest.was })}</p>}
          {isOverdue(received.data?.at ?? '', Date.now()) ? (
            <Muted>
              {t('tx.bound.aged', { when: formatTime(received.data?.at ?? ''), partner: name, cadence: t('tx.bound.cadence.daily') })}
            </Muted>
          ) : null}
          <ul className="vl-list">
            <li>{t('tx.bound.means', { partner: name })}</li>
            {boundStatement(received.data?.circuit ?? 'parallel').map((line) => <li key={line}>{line}</li>)}
            <li>{t('tx.bound.setup')}</li>
          </ul>
        </div>
      )}

      <p className="vl-muted">{t('tx.demo.slip.how', { jira: slipInstruction(), check: t('tx.demo.heartbeat') })}</p>
      <Button isDisabled={running || milestone.trim() === ''} onClick={() => { void send(); }}>
        {t('tx.demo.heartbeat')}
      </Button>
    </div>
  );
}
