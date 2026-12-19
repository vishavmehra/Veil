// technical-doc §4.1: the complete P0 list of UI-to-backend resolvers, as code (D-40).
// Nothing else may be added without editing this table, and an edit here is reviewed like protected logic.
// Updated by D-28 (label overrides), D-31 (commitment built by the backend), D-38 (inbox returns decisions), and on
// 2026-12-17 by three changes to existing rows (no new name): `gate.recordAnswer` can also report that the owner
// withheld a probe, `answers.list` carries the probe text, `agent.next` names the provider that was asked.
// One name was added on 2026-12-18 by the P2 task (the owner asked for process and absence proofs): `log.processProof`.
// Two names were added on 2026-12-17 with the owner's approval (Vishav Mehra, "approve you accordingly"): `partner.list`
// and `gate.getPolicy`. The screens could not show the paired sites or the saved policy without them (D-47, B-07).
//
// Two names were added on 2026-12-18 for P1 single-event disclosure (D-65), under the owner's standing leave to add
// documented resolvers: `log.events` (pick one event) and `log.export` (the file an auditor checks), and `log.disclose`
// (send one event to a paired partner; owner approved 2026-12-18 with the inbound handler it needs).
// Three names were added on 2026-12-18 by task transcript-export, under the owner's standing approval for documented resolvers
// (design-doc §14.2 and §15 name the signed export and the closing record; the verified-date file is what the open verifier reads):
// `inspector.exportSigned`, `inspector.close` and `schedule.exportDate`. `inspector.export` is unchanged.
// One name was added on 2026-12-18 by P1 item 11 (the model route of English-to-claim, D-87), under the owner's approval for
// documented resolvers: `agent.claim`. Its request holds the person's sentence and a schema id, nothing else.
// One name was added on 2026-12-18 for the least-disclosure request (design-doc §8.2, probe-language §9; owner approved
// 2026-12-18): `probe.askCheaper`. Its request holds a probe id and a ticket scope, nothing else.
// One name was added on 2026-12-19 by task fix-live3 (live check 3, N1; owner approval for new resolvers, 2026-12-18):
// `inspector.entry`, the Inspector drawer's question looked up by the row's own id. Its request holds a partner id and a row id.
// One more on 2026-12-19 by task fix-live3 (live check 3, N4): `partner.remove`, the data owner's administrator removes a
// partner for good and releases the tickets bound to it. Its request holds a partner id.
// One more on 2026-12-19 (owner approval, 14:00 IST, "do it"): `partner.setName`, an administrator gives a paired site a display
// name. A label on this site only (I-7); nothing crosses and nothing signed carries it. Its request holds a partner id and the text.
//
// Rule (§4.1): no request type carries file bytes, a `RecordRow` or an opaque value. Requests hold ids, probe
// text, bounded answer values, hashes and numbers only. The contract test that checks this imports `ResolverTable`.
//
// Every row marked DOC-GAP below had no field list in the docs; the shape here is the smallest one that the flows in
// `flow.md` and `design-doc.md` need, and the owner should confirm it.
import type { LeafDisclosure } from '../log/disclosure';
import type { LogEvent } from '../log/shape';
import type { Answer, AnswerValue, TranscriptEntry } from '../types/answer';
import type { Label } from '../types/labels';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';
import type { Head, InclusionProof } from '../types/log';
import type { OrgId, Partner } from '../types/partner';
import type { GateDecision, Probe, RefusalRule } from '../types/probe';
import type { ProcessProofFile, ProcessRule } from '../types/process';
import type { BoundCircuit, BoundProof, Edge, Task } from '../types/schedule';
import type { ClosureNoticeRejection, CompletionNoticeRejection, ProofRejection } from '../schedule/rejection';
import type { SignedTranscript } from '../transcript/signed';
import type { DateFile } from '../verify/date-file-parse';

/** D-38: a pending probe with the decision the gate already made for it. */
export interface InboxItem {
  probe: Probe;
  decision: GateDecision;
  /**
   * What became of a question no longer waiting: set only when the request asked for those too (`settled: true`), so the
   * owner's list keeps a question after it is answered (live-check bug 9). Absent on one that is waiting or was refused.
   */
  settled?: 'answered' | 'withheld' | 'expired';
}

/**
 * DOC-GAP: design-doc §14.2 lists time, type, summary and cost for each timeline row but gives no type. The summary
 * text is user-facing copy (`static/shared/copy.ts`), so the row carries the facts, not the sentence.
 */
export interface Crossing {
  n: number; // position in the timeline
  at: string; // ISO timestamp, set by the backend adapter
  // 'undelivered': this site queued a message of the kind `ref` names and gave up after OUTBOX_EXPIRY_MS without a 2xx.
  // 'completion': P2 evidence-backed completion notice (sent, or received and verified): the supplier's log records the day.
  // 'closed': the exchange of the ticket `ref` names was closed (design-doc §15); sent by the data owner, received by the asker.
  // 'proof-rejected': this site's own check refused a verified date the partner sent (D-138, B-52). Local to this site: the
  // sender is told nothing (SEC-08), nothing is stored or noted, and nothing is charged (the receiver of a date never is).
  // 'completion-rejected', 'closure-rejected': the same for a completion notice and for a closing notice (owner decision 2026-12-18).
  // Their own kinds, not 'proof-rejected', so a row never says "date" about a notice that is not one (I-7).
  kind:
    | 'probe' | 'answer' | 'head' | 'proof' | 'bound' | 'disclosure' | 'refusal' | 'undelivered' | 'completion' | 'closed'
    | 'proof-rejected'
    | 'completion-rejected' | 'closure-rejected'
    // 'cheaper-request': least-disclosure request (owner approval 2026-12-18). The data owner asked the asker to send a
    // cheaper form of the question `ref` names; sent by the owner, received by the asker. 0 bits on both sides.
    | 'cheaper-request'
    // 'removed' (live check 3, N4): this site's administrator removed the partner (`partner.remove`); `ref` is how many of
    // this site's tickets it released. Local to this site: nothing is sent, nothing is charged.
    | 'removed';
  ref: string; // probeId, proofId, head size, or for a disclosure the position of the event
  costBits: number; // 0 for refusals and public probes
  rule?: RefusalRule; // set when kind is 'refusal'
  withheld?: true; // a 'refusal' row for a charged question that was withheld, not refused (D-30): no rule, the charge stands
  /**
   * 'asker' on the rows the asking side writes about its own question: sent ('probe'), answered ('answer'), refused or
   * withheld ('refusal'). Absent on the data owner's rows and on rows written before it was recorded (live-check bug 6,
   * D-51 "Revisit"): it is how the asker's Inspector says "Question sent" and not "Question received". An enum, never data.
   */
  role?: 'asker';
  /** Set when kind is 'proof-rejected': why, as a code from the closed list. Never text from the sender. */
  rejected?: ProofRejection;
  /** Set when kind is 'completion-rejected': why, as a code from its own closed list. Never text from the sender. */
  rejectedCompletion?: CompletionNoticeRejection;
  /** Set when kind is 'closure-rejected': why, as a code from its own closed list. Never text from the sender. */
  rejectedClosure?: ClosureNoticeRejection;
  /**
   * Set on the site that received and verified a bound proof (D-34): the bound it now holds, for its own linked issue.
   * It is how the customer's screen lists verified dates without a resolver of its own (the table is closed, D-40).
   * `circuit` (P1 item 3) is which statement the date makes, from the pinned key its proof named; absent on rows written
   * before it was recorded, which were all 'parallel'.
   */
  verifiedBound?: { days: number; issueKey: string; milestoneRef: string; circuit?: BoundCircuit };
  /**
   * Set on the site that received and verified a completion notice (P2): the day the supplier's log records for the milestone
   * (`YYYY-MM-DD`, UTC), the leaf's position, and the size of the head that holds it. The screen reads it the same way as
   * `verifiedBound`, and the track record takes its "actual" date from it.
   */
  verifiedCompletion?: { issueKey: string; milestoneRef: string; day: string; seq: number; headSize: number };
  /**
   * Set, on both sites, on a proof row that carried a sub-supplier's bound (two hops, roadmap §2.2 #7): its step in working
   * days, and the sub-supplier named by its id only (the hash of its signing key). The cost then counts both ladder values.
   */
  upstream?: { days: number; org: OrgId };
  /** Set on a `disclosure` row, on both sites: the one event that was disclosed (P1, D-65). */
  disclosed?: DisclosedEvent;
  /**
   * Set on a `cheaper-request` row, on both sites: the form asked for, and its cost in bits as this site's own gate prices
   * it (the owner's schema in force on the owner's side, the shipped schema on the asker's). Probe text and a number only.
   */
  requested?: { text: string; costBits: number };
}

/**
 * The fields of a disclosed event the Inspector shows: what the other company now holds. `verified` is set only on the
 * receiving site: whether the event is in the log of the head that site had pinned. `reason` says why not.
 */
export interface DisclosedEvent extends LogEvent {
  verified?: boolean;
  reason?: string;
}

/** DOC-GAP: "page of crossings" has no shape; `next` is null on the last page. */
export interface CrossingPage {
  items: Crossing[];
  next: string | null;
}

/** DOC-GAP: `{ ... } -> Partner` for `partner.invite` conflicts with flow.md §1.1 (no partner exists yet), so it follows the flow. */
export interface PartnerInvite {
  code: string; // one-time pairing code (PAIRING_CODE_CHARS characters, PAIRING_CODE_TTL_MS)
  inboundUrl: string;
  fingerprint: string; // this site's key fingerprint, shown for out-of-band comparison
  /**
   * Only when the request named this site's own domain (P1, roadmap §2.2 #8): the signed file to publish there. `url` is
   * where a partner will look; `text` is the whole file. The signing key never leaves the backend, so this is the only way
   * a site can produce it.
   */
  identityFile?: { url: string; text: string };
}

/**
 * A bound this site sent to a partner, and what the daily check found since (P1: slip propagation, flow §6.1). It is
 * the supplier's own record, shown on the supplier's own screen: it names a milestone of the supplier's plan and a
 * ladder step, never a task, an estimate or the salt. Nothing in it is sent to the partner (D-47: rides in `partner.list`).
 */
export interface SentBound {
  partner: OrgId; // who it was sent to
  milestone: string; // the supplier's milestone issue key
  snapshotId: string; // the snapshot the last proof was about; `schedule.refresh` names it
  days: number; // the ladder step that was sent
  sentAt: string; // ISO
  /** Set when the daily check found the plan no longer fits that step: ISO time of the first check that did. */
  refreshDueSince?: string;
  /**
   * Set once the milestone was found resolved (P2): the UTC day the log records and what became of the notice to the partner.
   * `sent`: the notice went out. `waiting`: not enough budget yet, tried again at the next check. `late`: the day is outside
   * the window a notice may name, so only the log leaf was written.
   */
  completion?: { day: string; state: 'sent' | 'waiting' | 'late' };
}

/** One paired site, as the screens show it. Public facts only: no key, no address, no sequence number. */
export interface PartnerSummary {
  id: OrgId;
  name: string; // empty until the site is given a name
  fingerprint: string; // hash of both public keys, FINGERPRINT_CHARS hex characters; people compare it out of band
  state: Partner['state'];
  budget: { budgetBits: number; spentBits: number }; // the relationship account (D-32): all tickets together
}

/**
 * A partner whose domain this site looked up (P1 domain-bound identity): the file on that domain was signed by the keys the
 * partner holds now. It shows control of that domain's web server at `checkedAt` (ISO), nothing more. Dropped from the list
 * if the partner's keys change.
 */
export interface VerifiedDomain {
  partner: OrgId;
  domain: string;
  checkedAt: string;
}

/** `partner.list`: every partner this site knows, and this site's own fingerprint for the side-by-side comparison. */
export interface PartnerList {
  fingerprint: string;
  partners: PartnerSummary[];
  /** Bounds this site sent, on requests still open (P1 slip propagation). Beside the rows, so a row stays five facts. */
  sentBounds?: SentBound[];
  /** Domains looked up on confirm, beside the rows so a row stays five facts. */
  verifiedDomains?: VerifiedDomain[];
  /** True when this site can look a partner's domain up (its manifest allows the request). Absent: only the fingerprint check. */
  domainLookup?: true;
}

/** `gate.getPolicy`: the policy `gate.setPolicy` stored, or, when none was saved, what the gate applies by default. */
export interface PolicyView {
  saved: boolean;
  schemaId: string;
  budgetBits: number;
  labelOverrides: Record<string, Label>;
}

/** An answer with the text of the probe it answers, so a screen never has to remember which question was which. */
export interface AnswerItem extends Answer {
  probeText: string;
}

/** Which provider was asked for a suggestion. `none` is the deterministic planner; `rovo` is the agent platform (no backend call). */
export type AgentProviderName = 'none' | 'claude' | 'nebius' | 'meta' | 'rovo';

/**
 * A model that is set up (keys present, under its daily cap) and was not called for this `agent.next` reply: it is asked
 * only once the checklist has no question left. It names a provider and nothing else; no key, model id or prompt.
 */
export type AgentStandby = Exclude<AgentProviderName, 'none'>;

/**
 * `inspector.entry` (live check 3, N1): what this site holds about one question row, found by the row's own id, so the
 * Inspector's drawer needs no ticket filter. The data owner's side: the ticket and its transcript entry for the question
 * (the one with the answer, when one left). The asking side, which keeps no transcript: the ticket, its own question as it
 * sent it, and the answer it received. Empty for an id that is neither, or that belongs to another partner.
 */
export interface RowEntry {
  ticket?: string; // the issue key
  entry?: TranscriptEntry;
  sent?: { probeText: string; answer?: AnswerValue };
}

/** Fields with no content, for resolvers that take nothing. */
type Empty = Record<string, never>;

type Ok = { ok: boolean };

/** One entry per resolver: what the browser sends (`req`) and what it gets back (`res`). */
export interface ResolverTable {
  'gate.decide': { req: { probe: Probe; scope: string }; res: GateDecision };
  // The owner's browser reports what became of a probe the gate released: an answer, or the owner's decision to
  // withhold it (nothing leaves, the charge stands, the asker is told; D-38). The second form carries no value.
  'gate.recordAnswer': {
    req: { probeId: string; value: AnswerValue; tick: number; fileHash: string } | { probeId: string; withhold: true };
    res: Ok;
  };
  'probe.send': {
    req: { partner: OrgId; text: string; schemaId: string; scope: string };
    res: { probeId: string };
  };
  'probe.inbox': { req: { scope: string; settled?: boolean }; res: InboxItem[] };
  'answers.list': { req: { scope: string }; res: AnswerItem[] };
  'gate.setPolicy': {
    req: { scope: string; schemaId: string; budgetBits: number; labelOverrides?: Record<string, Label> };
    res: Ok;
  };
  'gate.getPolicy': { req: { scope: string }; res: PolicyView };
  // DOC-GAP: the table says "entries paged" but the request has no cursor; entry paging is the backend's concern for now.
  'ledger.get': { req: { partner: OrgId; scope: string }; res: LedgerAccount };
  'ledger.setBudget': { req: { partner: OrgId; scope: string; budgetBits: number }; res: LedgerEntry };
  'schedule.request': { req: { partner: OrgId; issueKey: string; milestoneRef: string }; res: Ok };
  'schedule.commit': { req: { snapshotId: string }; res: { head: Head; inclusion: InclusionProof } };
  'schedule.refresh': { req: { snapshotId: string; unchanged: true }; res: Ok };
  'inspector.export': { req: { partner: OrgId; scope: string }; res: TranscriptEntry[] };
  // `ref` is the row's own id: a question's id (live check 3, N1).
  'inspector.entry': { req: { partner: OrgId; ref: string }; res: RowEntry };
  // Design-doc §14.2 and §15. The same chain, signed by this site's key, with the closing record when the exchange is closed.
  'inspector.exportSigned': { req: { partner: OrgId; scope: string }; res: SignedTranscript };
  // Data owner: records where the chain ends in this site's witness log and tells the asker. Closing again changes nothing
  // until the chain has grown; then it records the new ending.
  'inspector.close': { req: { partner: OrgId; scope: string }; res: Ok & { count: number; finalHash: string } };
  // Customer: the verified date held for `proofId`, in the file format the open verifier checks, and the earlier history
  // fingerprint this site held when the date arrived (the one the file's consistency path starts from), when it is still known.
  'schedule.exportDate': { req: { partner: OrgId; proofId: string }; res: { file: DateFile; earlier?: Head } };
  'log.head': { req: Empty; res: Head };
  // P2 (docs/plans/p2-process-absence-proofs.md): a file for the owner to hand over, showing every event in positions [from, to)
  // in full and that `rule` holds for them. Read-only; nothing is sent to a partner. `size` picks an older signed head (the one a
  // verifier pinned). A rule that is false for the range gets no file: the reply names the first event that breaks it.
  'log.processProof': {
    req: { from: number; to: number; rule: ProcessRule; size?: number };
    res:
      | { ok: true; file: ProcessProofFile }
      | { ok: false; reason: 'bad-range' | 'too-many-leaves' | 'bad-rule' | 'bad-log' | 'rule-false'; seq?: number };
  };
  // P1 single-event disclosure (D-65). `log.events` lists the log newest first, five fields each (no salt, no digest), one
  // page at a time: `before` is the position to start below, null for the newest. `log.export` is one event with its salt and
  // inclusion proof against the newest head, and the public key that head is signed with: the file an auditor checks.
  // Both read only, administrator only; nothing crosses (the owner hands the file over, as with a transcript).
  'log.events': { req: { before: number | null }; res: { size: number; items: LogEvent[]; next: number | null } };
  'log.export': { req: { seq: number }; res: { disclosure: LeafDisclosure; signKey: string } };
  // `log.disclose` sends one event to a paired partner: the leaf and its inclusion proof against a head that partner has
  // pinned. It is a crossing: charged COST_DISCLOSURE_BITS to the named ticket and relationship accounts, in the Inspector.
  'log.disclose': { req: { partner: OrgId; seq: number; scope: string }; res: Ok };
  'schedule.snapshot': {
    req: { milestone: string };
    res: {
      tasks: Task[];
      edges: Edge[];
      snapshotId: string;
      salt: string;
      milestoneRef: string;
      milestoneIdx: number;
      /**
       * P1 item 3: the circuit the backend committed this plan for (BOUND_CIRCUIT). The browser plans and proves for it and
       * refuses when its staged proving files are another circuit. Absent means 'parallel'.
       */
      circuit?: BoundCircuit;
      /**
       * P2 what-if ladder: the issue key of each task, same order as `tasks` (padding rows have none). Goes to the supplier's
       * own browser with the rest of this response, so a scenario can say "ACME-12" and not "task 4". Never part of the
       * commitment, the proof or anything sent to a partner. Optional so a caller that does not need it can ignore it.
       */
      keys?: string[];
    };
  };
  // DOC-GAP: the table writes the field as "BoundProof" without a name; it is called `proof` here.
  'schedule.submit': { req: { partner: OrgId; proof: BoundProof }; res: Ok };
  // `domain` on `partner.invite` is this site's own domain, for which it returns the file to publish. `domain` on
  // `partner.confirm` is the partner's: the backend looks its file up and confirms only if it matches the partner's keys.
  'partner.invite': { req: { domain?: string }; res: PartnerInvite };
  'partner.join': { req: { code: string; inboundUrl: string }; res: Partner };
  'partner.confirm': { req: { partner: OrgId; domain?: string }; res: Partner };
  'partner.list': { req: Empty; res: PartnerList };
  // Live check 3, N4: an administrator removes a partner for good (state `suspended`) and releases its ticket bindings.
  'partner.remove': { req: { partner: OrgId }; res: Partner };
  // 2026-12-19: a display name for a paired site, set by an administrator. '' clears it. Returns the row `partner.list` now shows.
  'partner.setName': { req: { partner: OrgId; name: string }; res: PartnerSummary };
  // `scope` (live-check bug 11): a ticket's scope; only that ticket's rows, filtered before paging.
  'inspector.timeline': { req: { partner: OrgId; cursor: string | null; scope?: string }; res: CrossingPage };
  // DOC-GAP: the shape of a diagnosis is not defined yet (design-doc §A8: every sentence cites answers).
  // P1 item 11, the model route of English-to-claim. `english` is what the person typed (cut and cleaned before a model is
  // told it); `schemaId` names a schema the backend holds, so the field list a model sees is never the browser's word.
  // `draft` is a question a model proposed that the real parser, typer and release rule all accept; it is text for the
  // person to read, edit and send themselves. `provider` is the model that was asked, `none` when none was (none set up,
  // or the paid model step is locked). No draft with a named provider means its reply was dropped.
  'agent.claim': { req: { english: string; schemaId: string }; res: { draft?: string; provider: AgentProviderName } };
  // Least-disclosure request (design-doc §8.2; owner approval 2026-12-18). The data owner asks the asker to send a cheaper
  // form of a question it received: the backend picks the form (core `lessDisclosing` on the probe text and the schema in
  // force, cheapest first), so the browser names only the question. One per question; 0 bits; a crossing on both sites.
  'probe.askCheaper': { req: { probeId: string; scope: string }; res: { text: string; costBits: number } };
  'agent.next': {
    // `schemaId` is the kind of the ticket's file (a schema id); the agent asks the pack written for it. Absent: `har/1`.
    // Not file content: the same string `probe.send` carries.
    req: { scope: string; schemaId?: string };
    // `provider` is the model that was called (`none`: the checklist alone). `standby` is only present with `none`.
    res:
      | { probeText: string; provider: AgentProviderName; standby?: AgentStandby }
      | { diagnosis: string; provider: AgentProviderName; standby?: AgentStandby };
  };
}

export type ResolverName = keyof ResolverTable;
export type ResolverRequest<N extends ResolverName> = ResolverTable[N]['req'];
export type ResolverResponse<N extends ResolverName> = ResolverTable[N]['res'];

// Exhaustive by construction: adding a name to `ResolverTable` without listing it here is a compile error.
const NAME_TABLE: Record<ResolverName, true> = {
  'gate.decide': true,
  'gate.recordAnswer': true,
  'probe.send': true,
  'probe.inbox': true,
  'answers.list': true,
  'gate.setPolicy': true,
  'gate.getPolicy': true,
  'ledger.get': true,
  'ledger.setBudget': true,
  'schedule.request': true,
  'schedule.commit': true,
  'schedule.refresh': true,
  'inspector.export': true,
  'inspector.entry': true,
  'inspector.exportSigned': true,
  'inspector.close': true,
  'schedule.exportDate': true,
  'log.head': true,
  'log.processProof': true,
  'log.events': true,
  'log.export': true,
  'log.disclose': true,
  'schedule.snapshot': true,
  'schedule.submit': true,
  'partner.invite': true,
  'partner.join': true,
  'partner.confirm': true,
  'partner.list': true,
  'partner.remove': true,
  'partner.setName': true,
  'inspector.timeline': true,
  'agent.next': true,
  'agent.claim': true,
  'probe.askCheaper': true,
};

/** Every resolver the backend may expose, in table order. Frozen: the list cannot grow at run time. */
export const RESOLVER_NAMES: readonly ResolverName[] = Object.freeze(
  Object.keys(NAME_TABLE) as ResolverName[],
);
