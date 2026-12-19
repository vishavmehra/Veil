// The Inspector's detail drawer for one crossing (design-doc §14): the question as received, how it was checked, and the
// one answer that left. It is its own chunk, drawn only once a row is opened, so the question parser, the type checker
// and the answer formatter are not part of what the Inspector needs to paint.
import type {
  ClosureNoticeRejection,
  CompletionNoticeRejection,
  CompletionRejection,
  Crossing,
  PinnedLeafRejection,
  ProofRejection,
  RowEntry,
  TranscriptEntry,
} from '@veil/core';
import { useEffect, useRef, useState } from 'react';
import { forgeInvoke } from '../shared/bridge';
import { COPY, t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import { deriveAuto } from '../shared/derive';
import { describeShape, formatCost, formatEpoch, formatTime } from '../shared/format';
import { entryAnswerText } from '../shared/TranscriptPanel';
import { ErrorNote, Heading, Muted, Nest, RefusalNote } from '../shared/ui';
import { rowText } from './TimelineTable';

const TEXT_KINDS: ReadonlySet<Crossing['kind']> = new Set(['probe', 'answer', 'refusal']);

/** What the row's own lookup has given so far (live check 3, N1). */
export interface Lookup { row?: RowEntry; error?: string; loading: boolean }

/**
 * Live check 3, N1: a question row's text, looked up by the row's id when the ticket's transcript is not loaded (Ticket key
 * blank) or does not exist (the asking side keeps none). Once per opened row; the answer is a bounded value, never data.
 */
function useRowEntry(partner: string | undefined, ref: string, wanted: boolean): Lookup {
  const [got, setGot] = useState<{ ref: string; row?: RowEntry; error?: string } | undefined>(undefined);
  const ask = wanted && partner !== undefined;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    forgeInvoke('inspector.entry', { partner, ref }).then(
      (row) => { if (live) setGot({ ref, row }); },
      (e: unknown) => { if (live) setGot({ ref, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
  }, [ask, partner, ref]);
  const mine = got?.ref === ref ? got : undefined;
  return { ...mine, loading: ask && mine === undefined };
}

export function InspectorDrawer(props: {
  crossing: Crossing;
  entry: TranscriptEntry | undefined;
  /** The partner the Inspector shows; with it a row whose entry is not loaded is looked up by its id (live check 3, N1). */
  partner?: string | undefined;
  /** The cost the row shows (`shownCost`); the stored one when not given. */
  cost?: number;
  onClose: () => void;
}) {
  const { crossing } = props;
  const cost = props.cost ?? crossing.costBits;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, [crossing.n]);
  const lookup = useRowEntry(props.partner, crossing.ref, props.entry === undefined && TEXT_KINDS.has(crossing.kind));

  return (
    <aside
      className="vl-drawer"
      role="dialog"
      aria-label={t('tx.insp.drawer.title', { n: crossing.n })}
      onKeyDown={(e) => { if (e.key === 'Escape') props.onClose(); }}
    >
      <div className="vl-card-head">
        <Heading look="card">{t('tx.insp.drawer.title', { n: crossing.n })}</Heading>
        <button type="button" className="vl-link" ref={closeRef} onClick={props.onClose}>{t('tx.insp.drawer.close')}</button>
      </div>
      <Nest>
        <p>{t(rowText(crossing))} · {formatTime(crossing.at)} · {formatCost(cost)}</p>
        {crossing.rule === undefined ? null : <p>{t('tx.insp.refusal.rule', { rule: crossing.rule })}</p>}
        {crossing.disclosed === undefined ? null : <DisclosedEventNote event={crossing.disclosed} />}
        {crossing.rejected === undefined ? null : <RejectedProofNote code={crossing.rejected} />}
        {crossing.rejectedCompletion === undefined ? null : <RejectedCompletionNote code={crossing.rejectedCompletion} />}
        {crossing.rejectedClosure === undefined ? null : <RejectedClosureNote code={crossing.rejectedClosure} />}
        {crossing.requested === undefined ? null : <RequestedFormNote requested={crossing.requested} />}
        <QuestionPart kind={crossing.kind} entry={props.entry} lookup={lookup} cost={cost} />
      </Nest>
    </aside>
  );
}

/**
 * The question part of the drawer: the transcript entry (the data owner's side), or the question this site sent and the
 * answer it received (the asking side), with the ticket when it came from the row's own lookup (live check 3, N1).
 */
export function QuestionPart(props: { kind: Crossing['kind']; entry: TranscriptEntry | undefined; lookup: Lookup; cost: number }) {
  const { row } = props.lookup;
  const entry = props.entry ?? row?.entry;
  const body = entry !== undefined ? <EntryView entry={entry} cost={props.cost} />
    : row?.sent !== undefined ? <SentView sent={row.sent} />
    : !TEXT_KINDS.has(props.kind) ? null
    : props.lookup.error !== undefined ? <ErrorNote message={props.lookup.error} />
    : <Muted>{t(props.lookup.loading ? 'tx.common.loading' : 'tx.insp.drawer.notfound')}</Muted>;
  return (
    <>
      {row?.ticket === undefined ? null : <p>{t('tx.insp.drawer.ticket', { key: row.ticket })}</p>}
      {body}
    </>
  );
}

function AnswerPart(props: { probeText: string; answer: TranscriptEntry['answer'] }) {
  return props.answer === undefined ? (
    <Muted>{t('tx.insp.drawer.noanswer')}</Muted>
  ) : (
    <div>
      <Heading look="sub">{t('tx.insp.drawer.answer')}</Heading>
      <p><strong>{entryAnswerText({ probeText: props.probeText, answer: props.answer })}</strong></p>
      <Muted>{t('tx.insp.drawer.reveals')}</Muted>
    </div>
  );
}

/** The asking side's own question and the answer it received (live check 3, N1). It holds no gate decision of the owner's. */
function SentView(props: { sent: NonNullable<RowEntry['sent']> }) {
  return (
    <div>
      <Heading look="sub">{t('tx.insp.drawer.sent')}</Heading>
      <p><code className="vl-mono">{props.sent.probeText}</code></p>
      <AnswerPart probeText={props.sent.probeText} answer={props.sent.answer} />
    </div>
  );
}

function EntryView(props: { entry: TranscriptEntry; cost: number }) {
  const { entry, cost } = props;
  const derived = deriveAuto(entry.probeText);
  return (
    <div>
      <Heading look="sub">{t('tx.insp.drawer.probe')}</Heading>
      <p><code className="vl-mono">{entry.probeText}</code></p>
      <Heading look="sub">{t('tx.insp.drawer.derivation')}</Heading>
      {/* The gate's own decision first: a refusal it made (budget, partner, policy) is not one the text alone shows here.
          The cost is the row's, never a re-pricing here with the shipped schema (live-check bug 5). */}
      {entry.decision.kind === 'refuse' ? (
        <RefusalNote rule={entry.decision.rule} detail={entry.decision.detail} />
      ) : derived.ok ? (
        <p>
          {t('tx.insp.drawer.uses', {
            label: t(`tx.label.${derived.typed.resultLabel}`),
            shape: describeShape(derived.typed.shape),
            cost: formatCost(cost),
          })}
        </p>
      ) : (
        <RefusalNote rule={derived.rule} detail={derived.detail} />
      )}
      <AnswerPart probeText={entry.probeText} answer={entry.answer} />
    </div>
  );
}

/** The sentence for a code: its own when it has one, else its family (the history fingerprint, the sub-supplier date), else the default. */
function whyId(code: ProofRejection): CopyId {
  const family = code.startsWith('head-') || code === 'wrong-log' ? 'head' : code.startsWith('upstream-') ? 'upstream' : code;
  const id = `tx.insp.proofrej.why.${family}`;
  return Object.hasOwn(COPY, id) ? (id as CopyId) : 'tx.insp.proofrej.why.default';
}

/**
 * What a `proof-rejected` row says (D-138, B-52): this site's own check did not accept a verified date, and why. The code is
 * from a closed list this site made, never text from the sender; the sentence is chosen by it.
 */
export function RejectedProofNote(props: { code: ProofRejection }) {
  return (
    <div>
      <p>{t('tx.insp.proofrej.lead')}</p>
      <p>{t(whyId(props.code))}</p>
      <Muted>{t('tx.insp.proofrej.code', { code: props.code })}</Muted>
      <Muted>{t('tx.insp.proofrej.silent')}</Muted>
    </div>
  );
}

// The families of a completion or closing notice's codes (owner decision 2026-12-18). Typed by the closed lists, so a code added there
// to a family is a type error here until it is placed, and one that is placed nowhere falls to the default sentence.
const EVENT_CODES: Record<PinnedLeafRejection, true> = {
  'untrusted-head': true, 'bad-head': true, 'inclusion-mismatch': true, 'bad-leaf': true, 'leaf-not-in-log': true,
  'unknown-partner': true, flagged: true, 'no-pin': true,
};
const DAY_CODES: Record<Exclude<CompletionRejection, 'wrong-leaf'>, true> = {
  'not-a-day': true, 'before-plan': true, 'outside-window': true, 'after-head': true,
};

/** The sentence for a code of a notice: its own when it has one, else its family (head, event, day), else the default. */
function noticeWhyId(ns: 'complrej' | 'closrej', code: CompletionNoticeRejection | ClosureNoticeRejection): CopyId {
  const family = code.startsWith('head-') || code === 'wrong-log' || code === 'bad-head-time' ? 'head'
    : Object.hasOwn(EVENT_CODES, code) ? 'event'
    : Object.hasOwn(DAY_CODES, code) ? 'day'
    : code;
  const id = `tx.insp.${ns}.why.${family}`;
  return Object.hasOwn(COPY, id) ? (id as CopyId) : (`tx.insp.${ns}.why.default` as CopyId);
}

function NoticeNote(props: { lead: CopyId; why: CopyId; code: string }) {
  return (
    <div>
      <p>{t(props.lead)}</p>
      <p>{t(props.why)}</p>
      <Muted>{t('tx.insp.proofrej.code', { code: props.code })}</Muted>
      <Muted>{t('tx.insp.proofrej.silent')}</Muted>
    </div>
  );
}

/** What a `completion-rejected` row says: this site's own check did not accept a completion notice, and why. The code is from a closed list this site made. */
export function RejectedCompletionNote(props: { code: CompletionNoticeRejection }) {
  return <NoticeNote lead="tx.insp.complrej.lead" why={noticeWhyId('complrej', props.code)} code={props.code} />;
}

/** What a `closure-rejected` row says: this site's own check did not accept a notice that the other company closed an exchange, and why. */
export function RejectedClosureNote(props: { code: ClosureNoticeRejection }) {
  return <NoticeNote lead="tx.insp.closrej.lead" why={noticeWhyId('closrej', props.code)} code={props.code} />;
}

/**
 * The one event a `disclosure` row is about (P1, D-65). Fields come from another company on the receiving side, so they are
 * drawn as text only. On the receiving side the verdict is the backend's own check against the pinned head; on the sending
 * side the line says what else the partner holds.
 */
export function DisclosedEventNote(props: { event: NonNullable<Crossing['disclosed']> }) {
  const e = props.event;
  const typeId = `tx.hist.type.${e.type}` as const;
  const bad = e.reason === undefined ? undefined : (`tx.insp.drawer.event.bad.${e.reason}` as CopyId);
  return (
    <div>
      <p>
        {t('tx.insp.drawer.event', {
          n: e.seq,
          type: t(typeId),
          subject: e.subject,
          time: formatEpoch(e.sourceAt),
          source: e.sourceId,
        })}
      </p>
      {e.verified === undefined ? (
        <Muted>{t('tx.insp.drawer.event.sent')}</Muted>
      ) : e.verified ? (
        <p role="status">{t('tx.insp.drawer.event.ok')}</p>
      ) : (
        <ErrorNote message={t(bad !== undefined && bad in COPY ? bad : 'tx.insp.drawer.event.bad.default')} />
      )}
    </div>
  );
}

/**
 * What a `cheaper-request` row says (least-disclosure request, owner approval 2026-12-18): the form asked for and its cost as
 * this site's own gate prices it. On the asker's side the text came from another company: it is drawn as text only, and it
 * was kept only because it is a form of this site's own question (core `acceptRequestedForm`).
 */
export function RequestedFormNote(props: { requested: NonNullable<Crossing['requested']> }) {
  return (
    <div>
      <p>{t('tx.insp.cheaper.form')} <code className="vl-mono">{props.requested.text}</code> · {formatCost(props.requested.costBits)}</p>
      <Muted>{t('tx.insp.cheaper.note')}</Muted>
    </div>
  );
}
