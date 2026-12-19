// Small presentational pieces shared by the three bundles. Atlassian components where one exists (Button, Lozenge,
// Banner); plain elements and the product's design tokens elsewhere. Meaning is never carried by colour alone: every
// coloured mark also says its word (design-doc §20).
import Button from '@atlaskit/button/default/button';
import Lozenge from '@atlaskit/lozenge';
import type { Label, RefusalRule } from '@veil/core';
import { BUDGET_WARN_FRACTION } from '@veil/core';
import type { CSSProperties, ReactNode } from 'react';
import { t } from './copy';
import type { ProbeStatus } from './engine';
import { formatCost, refusalText } from './format';
import { useChangeCount } from './hooks';
import { Heading, Nest } from './outline';

export { Button };
export { Heading, Nest, Page, Titled } from './outline';

export function Card(props: { title: string; id?: string; children: ReactNode; aside?: ReactNode }) {
  const heading = props.id === undefined ? undefined : `${props.id}-h`;
  return (
    <section className="vl-card" aria-labelledby={heading}>
      <div className="vl-card-head">
        <Heading id={heading} look="card">{props.title}</Heading>
        {props.aside}
      </div>
      <Nest>{props.children}</Nest>
    </section>
  );
}

/**
 * What a locked paid feature shows in place of itself (P2 Marketplace billing): one plain statement and who can change it,
 * as a status, not an error. `children` says what is locked and what is not.
 */
export function PaidPlanNotice(props: { children: ReactNode }) {
  return (
    <Card title={t('tx.plan.needed')} id="plan-needed">
      <div role="status">
        <p>{props.children}</p>
        <Muted>{t('tx.plan.choose')}</Muted>
      </div>
    </Card>
  );
}

export const Mono = (props: { children: ReactNode }) => <code className="vl-mono">{props.children}</code>;

export const Muted = (props: { children: ReactNode }) => <p className="vl-muted">{props.children}</p>;

/** A calm empty state: says what is missing and, in the words passed in, how it fills. */
export const Empty = (props: { children: ReactNode }) => <p className="vl-empty">{props.children}</p>;

/** Loading names itself in words; the bars only hold the shape of what is coming. */
export const Loading = () => (
  <div className="vl-loading" role="status">
    <span className="vl-skel" aria-hidden="true" />
    <span className="vl-skel vl-skel-short" aria-hidden="true" />
    <p className="vl-muted">{t('tx.common.loading')}</p>
  </div>
);

const LABEL_LOOK = { public: 'success', secret: 'warning', sealed: 'danger' } as const;

export const LabelLozenge = (props: { label: Label }) => (
  <Lozenge appearance={LABEL_LOOK[props.label]}>{t(`tx.label.${props.label}`)}</Lozenge>
);

export const CostLozenge = (props: { bits: number }) => (
  <Lozenge appearance={props.bits === 0 ? 'neutral' : 'information'}>{formatCost(props.bits)}</Lozenge>
);

const STATUS_LOOK: Record<ProbeStatus, { appearance: 'neutral' | 'information' | 'success' | 'warning' | 'danger'; text: string }> = {
  pending: { appearance: 'neutral', text: t('tx.status.pending') },
  checking: { appearance: 'information', text: t('tx.status.checking') },
  evaluating: { appearance: 'information', text: t('tx.status.evaluating') },
  queued: { appearance: 'information', text: t('tx.status.queued') },
  released: { appearance: 'success', text: t('tx.status.released') },
  withheld: { appearance: 'warning', text: t('tx.status.withheld') },
  declined: { appearance: 'warning', text: t('tx.status.declined') },
  refused: { appearance: 'danger', text: t('tx.status.refused') },
};

/**
 * The status word sits in the lozenge; a status written as sentences ("Withheld. No answer was sent. ...") keeps its
 * first word there and the rest beside it, because a lozenge cuts long text short and the rest says what the cost does.
 */
export function StatusLozenge(props: { status: ProbeStatus }) {
  const { appearance, text } = STATUS_LOOK[props.status];
  const split = text.indexOf('. ');
  const word = split < 0 ? text : text.slice(0, split);
  const note = split < 0 ? '' : text.slice(split + 2);
  const changes = useChangeCount(props.status);
  return (
    <>
      <span className="vl-status" key={changes} data-changed={changes > 0}>
        <Lozenge appearance={appearance}>{word}</Lozenge>
      </span>
      {note === '' ? null : <span className="vl-status-note">{note}</span>}
    </>
  );
}

/** Above this many bits the bar is one smooth track: a segment per bit stops being readable. Presentation only. */
const METER_MAX_SEGMENTS = 32;

/**
 * A bar and its words: "3 of 16 used". One segment per bit while the budget is small, so the bar is the unit the ledger
 * counts in. Says "used up" in words when full; the colour is a second cue only. The fill and the count move when it changes.
 */
export function BudgetMeter(props: { title: string; spent: number; budget: number }) {
  const { spent, budget } = props;
  const fraction = budget <= 0 ? 1 : Math.min(1, spent / budget);
  const state = fraction >= 1 ? 'out' : fraction >= BUDGET_WARN_FRACTION ? 'warn' : 'ok';
  const changes = useChangeCount(spent);
  const text = t('tx.panel.budget', { s: spent, b: budget });
  const segmented = budget >= 2 && budget <= METER_MAX_SEGMENTS;
  const look = { '--vl-fraction': fraction, '--vl-seg': segmented ? budget : 1 } as CSSProperties;
  // Said when the count changes, never when the screen loads (`changes` is 0 on first paint). Colour is not the only cue:
  // a low budget says so in words, and so does a used-up one.
  const spoken =
    changes === 0 ? '' : [t('tx.a11y.budget', { title: props.title, used: text }), state === 'warn' ? t('tx.panel.budget.low') : '', state === 'out' ? t('tx.panel.budget.out') : ''].filter(Boolean).join(' ');
  return (
    <div className="vl-meter" data-state={state}>
      <div className="vl-meter-head">
        <span className="vl-meter-title">{props.title}</span>
        <span className="vl-meter-text" key={changes} data-bump={changes > 0}>{text}</span>
      </div>
      <span className="vl-sr-only" role="status">{spoken}</span>
      <div
        className="vl-meter-bar"
        role="meter"
        aria-label={props.title}
        aria-valuemin={0}
        aria-valuemax={Math.max(budget, 1)}
        aria-valuenow={Math.min(spent, Math.max(budget, 1))}
        aria-valuetext={text}
        data-segmented={segmented}
        style={look}
      >
        <span className="vl-meter-fill" />
      </div>
      {state === 'out' ? <div className="vl-meter-out">{t('tx.panel.budget.out')}</div> : null}
      {state === 'warn' ? <div className="vl-meter-low">{t('tx.panel.budget.low')}</div> : null}
    </div>
  );
}

/**
 * The one animation (design-doc §20): an answer moving across the boundary line on release. Local on the left of the
 * line, crossed on the right. `play` is true only when the release happened while this screen was open; an answer that
 * left earlier is drawn already on the right. Decoration only: the status and the answer are written out beside it.
 */
export const BoundaryCrossing = (props: { play: boolean }) => (
  <div className="vl-cross" data-play={props.play} aria-hidden="true">
    <span className="vl-cross-here">{t('tx.cross.here')}</span>
    <span className="vl-cross-line" />
    <span className="vl-cross-there">{t('tx.cross.there')}</span>
    <span className="vl-cross-chip">{t('tx.status.released')}</span>
  </div>
);

/**
 * A refusal: the rule's fixed words, then the core's data-independent detail. With no rule (the asker's site was told
 * only that its question was refused, D-58), that it was refused and cost nothing (live check 3, N3).
 */
export function RefusalNote(props: { rule: RefusalRule | undefined; detail: string }) {
  const text = props.rule === undefined ? { headline: t('tx.panel.refused.unnamed'), detail: '' } : refusalText(props.rule, props.detail);
  return (
    <div className="vl-refusal">
      <Lozenge appearance="danger">{t('tx.status.refused')}</Lozenge> <span>{text.headline}</span>
      {text.detail === '' ? null : <div className="vl-muted">{text.detail}</div>}
    </div>
  );
}

export const ErrorNote = (props: { message: string }) => (
  <p role="alert" className="vl-error">
    {t('tx.common.error', { reason: props.message })}
  </p>
);

/** Announces releases and refusals with their cost to screen readers (design-doc §21). */
export const LiveRegion = (props: { message: string }) => (
  <div className="vl-sr-only" role="status" aria-live="polite">
    {props.message}
  </div>
);

export const Fingerprint = (props: { label: string; value: string }) => (
  <div className="vl-fp">
    <span className="vl-muted">{props.label}</span> <code className="vl-mono vl-fp-value">{props.value}</code>
  </div>
);

/** A labelled text input or select wrapper. */
export function Field(props: { label: string; children: ReactNode }) {
  return (
    <label className="vl-field">
      <span className="vl-field-label">{props.label}</span>
      {props.children}
    </label>
  );
}
