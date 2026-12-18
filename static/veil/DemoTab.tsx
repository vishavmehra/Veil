// The guided demo (demo-script.md): both sides of a support case on one page, a sample file that never leaves the
// browser, and two buttons that send questions meant to be refused. The steps below are a checklist that follows the
// product's own records (an answer exists, a refusal is listed, a verified date crossed); it never moves anything itself.
// The demo's partner is this site over a loopback link (D-51), so its id is this site's own id (`log.head().org`). Pressing
// "Begin" pairs the site with itself through the ordinary `partner.join` and `partner.confirm`; after that every message
// takes the same signing, gate and ledger path as between two sites.
// VERIFY IN FORGE: the loopback round trip is tested in-process (test/backend/loopback.test.ts); it has not run on a live site.
// If it fails there, the page shows the backend's own reason under the steps.
import Lozenge from '@atlaskit/lozenge';
import { useCallback, useEffect, useState } from 'react';
import { PanelApp } from '../panel/PanelApp';
import { PortalApp } from '../portal/PortalApp';
import { forgeInvoke } from '../shared/bridge';
import { t } from '../shared/copy';
import {
  DEMO_SECRET_QUESTION,
  NO_EVIDENCE,
  demoDone,
  demoHints,
  demoProgress,
  demoTicket,
  hintText,
  mark,
  readEvidence,
  restoreRun,
  setupLoopback,
  stepText,
} from '../shared/demo';
import type { DemoStepId, DemoStepState, DemoTarget } from '../shared/demo';
import { usePoll } from '../shared/hooks';
import { isDemo, knownPartners, readDemoRun, rememberPartner, setDemo, writeDemoRun } from '../shared/store';
import { Button, Card, ErrorNote, Muted, Titled } from '../shared/ui';
import sampleHar from '../../demo/trace.sample.har?raw';
import { DemoSupplier } from './DemoSupplier';

/** The sample file as a File object, so the engine reads it exactly like a file the owner chose. */
const makeSampleFile = (): File => new File([sampleHar], 'trace.sample.har', { type: 'application/json' });

const STATE_LOOK = { done: 'success', current: 'information', todo: 'neutral' } as const satisfies Record<DemoStepState, string>;

/** The pack's one Secret question, selectable, with a copy button. Copying is a convenience; the text is plain text too. */
function SecretQuestion() {
  const copy = (): void => {
    // VERIFY IN FORGE: the clipboard may be blocked inside the Custom UI frame. The text stays selectable if it is.
    try {
      void navigator.clipboard.writeText(DEMO_SECRET_QUESTION).catch(() => undefined);
    } catch {
      /* blocked: the person selects the text instead */
    }
  };
  return (
    <div className="vl-row">
      <code className="vl-mono">{DEMO_SECRET_QUESTION}</code>
      <Button onClick={copy}>{t('tx.common.copy')}</Button>
    </div>
  );
}

export function DemoTab(props: { onOpen?: (tab: DemoTarget) => void }) {
  const [started, setStarted] = useState(isDemo);
  const [run, setRun] = useState(() => restoreRun(readDemoRun()));
  const ticket = demoTicket(run.round);

  useEffect(() => {
    writeDemoRun(run);
  }, [run]);

  const head = usePoll(started ? () => forgeInvoke('log.head', {}) : null, 60_000, [started]);
  const self = head.data?.org;

  // Pair this site with itself once the demo has begun (idempotent: an already active pairing is left as it is).
  const [loopback, setLoopback] = useState(false);
  const [setupError, setSetupError] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!started || self === undefined) return undefined;
    let live = true;
    setupLoopback(forgeInvoke)
      .then((partner) => {
        if (!live) return;
        rememberPartner({ id: partner.id, name: t('tx.demo.loopback.name'), state: partner.state });
        setSetupError(undefined);
        setLoopback(true);
      })
      .catch((e: unknown) => {
        if (live) setSetupError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [started, self]);

  const evidenceRead = usePoll(
    started && self !== undefined ? () => readEvidence(forgeInvoke, { self, ticket, partners: knownPartners(), loopback }) : null,
    3000,
    [started, self, ticket, loopback],
  );
  const evidence = evidenceRead.data?.evidence ?? NO_EVIDENCE;
  const progress = demoProgress(evidence, run.marks);

  const markStep = useCallback((id: DemoStepId): void => {
    setRun((r) => ({ ...r, marks: mark(r.marks, id) }));
  }, []);

  // Called by the customer view when "Load sample file" is pressed: the file is built here, in this browser, and read by
  // the same code as a file the owner chooses. It is never sent to a resolver.
  const sampleFile = useCallback((): File => {
    markStep('file');
    return makeSampleFile();
  }, [markStep]);

  const open = (id: DemoStepId, tab: DemoTarget): void => {
    if (id === 'inspect' || id === 'limits') markStep(id);
    props.onOpen?.(tab);
  };

  return (
    <Titled title={t('tx.demo.title')}>
      <p>{t('tx.demo.intro')}</p>
      <p className="vl-muted">{t('tx.demo.partner')}</p>
      {started ? (
        <div className="vl-row">
          <Button onClick={() => { setRun((r) => ({ round: r.round + 1, marks: [] })); }}>{t('tx.demo.reset')}</Button>
          <span className="vl-muted">{t('tx.demo.request', { ticket })}</span>
        </div>
      ) : (
        <Button appearance="primary" onClick={() => { setDemo(true); setStarted(true); }}>{t('tx.demo.begin')}</Button>
      )}
      {started ? <Muted>{t('tx.demo.reset.note')}</Muted> : null}

      {!started ? null : (
        <>
          <Card title={t('tx.demo.steps.title')} id="demo-steps">
            {setupError === undefined ? null : <ErrorNote message={t('tx.demo.setup.failed', { reason: setupError })} />}
            {evidenceRead.data?.problem === undefined ? null : <ErrorNote message={evidenceRead.data.problem} />}
            <ol className="vl-list">
              {progress.map(({ step, state }) => (
                <li key={step.id} className="vl-item" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                  <div className="vl-row">
                    <Lozenge appearance={STATE_LOOK[state]}>{t(`tx.demo.state.${state}`)}</Lozenge>
                    <span>{stepText(step)}</span>
                    {step.open === undefined ? null : (
                      <Button onClick={() => { open(step.id, step.open?.tab ?? 'inspector'); }}>{t(step.open.label)}</Button>
                    )}
                  </div>
                  {demoHints(step.id, evidence).map((h) => (
                    <div key={h.kind}>
                      <Muted>{hintText(h)}</Muted>
                      {h.kind === 'secret' ? <SecretQuestion /> : null}
                    </div>
                  ))}
                </li>
              ))}
            </ol>
            {demoDone(evidence, run.marks) ? <p role="status">{t('tx.demo.done')}</p> : null}
          </Card>

          {self === undefined ? <Muted>{head.error === undefined ? t('tx.common.loading') : t('tx.demo.nopartner')}</Muted> : null}
          {self === undefined ? null : (
            <div className="vl-two" key={ticket}>
              <Card title={t('tx.demo.customer')} id="demo-customer">
                <PortalApp ticketKey={ticket} demo partner={self} sampleFile={sampleFile} />
              </Card>
              <Card title={t('tx.demo.vendor')} id="demo-vendor">
                <PanelApp ticketKey={ticket} demo partner={self} />
              </Card>
            </div>
          )}

          {self === undefined ? null : (
            <Card title={t('tx.demo.supplier.title')} id="demo-supplier">
              <DemoSupplier key={ticket} self={self} ticket={ticket} />
            </Card>
          )}
        </>
      )}
    </Titled>
  );
}
