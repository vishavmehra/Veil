// Evidence-backed completion (P2; docs/plans/p2-evidence-completion.md). When the supplier resolves a milestone a customer holds
// a verified date for, the supplier's witness log records it as one leaf and the customer is sent that leaf with its inclusion
// proof. These are the pure rules for what that leaf is and when a receiver accepts it. Nothing here touches storage or the
// network, and nothing here knows an issue key: the only name in the leaf is `milestoneRef`, which the customer already holds.
//
// Why the date is a whole UTC day inside a fixed window: the receiver can learn only which of COMPLETION_WINDOW_DAYS days the
// supplier named, so the number of things it can learn is bounded and the charge (COST_COMPLETION_BITS) is the log2 of that
// number plus "no notice" (technical-doc §5.2, design-doc §10.2). The window is anchored on the day of the plan the customer was
// shown, a thing it already holds, so no data decides who may learn what.
import { COMPLETION_WINDOW_DAYS } from '../config';
import type { ConsistencyProof, Head, InclusionProof, Leaf } from '../types/log';

const DAY_MS = 86_400_000;

/** The completion notice as it crosses: the leaf and the proof that it is in a log the receiver has pinned. */
export interface CompletionNotice {
  kind: 'completion';
  /** ULID. Only used to name the crossing in the Inspector. */
  id: string;
  /** Decimal reference of the milestone, as the customer holds it. */
  milestoneRef: string;
  /** The supplier's head holding the leaf. */
  head: Head;
  /** From the head the receiver pinned to this head. Absent when the receiver already holds this head. */
  consistency?: ConsistencyProof;
  leaf: Leaf;
  inclusion: InclusionProof;
}

/** The fields of a completion leaf that the sender chooses (the log adds `seq` and `salt`). */
export type CompletionLeafFields = Omit<Leaf, 'seq' | 'salt'>;

export type CompletionRejection =
  | 'wrong-leaf' // not the completion leaf of this milestone
  | 'not-a-day' // a time of day was named: finer than the window is charged for
  | 'before-plan' // earlier than the day of the plan the customer was shown
  | 'outside-window' // later than the window the charge covers
  | 'after-head'; // a date later than the head that holds it

export type CompletionCheck = { ok: true; day: number } | { ok: false; reason: CompletionRejection };

/** Start of the UTC day containing `ms`. */
export const dayStart = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

export const completionSourceId = (milestoneRef: string): string => `completion:${milestoneRef}`;

/** The text the digest hashes. It names the day, so a leaf cannot be moved to another day without breaking its digest. */
export const completionDigestText = (milestoneRef: string, dayMs: number): string =>
  `veil/completion/1:${milestoneRef}:${dayMs}`;

/**
 * The leaf for "this milestone was resolved on the UTC day of `resolvedAt`". Only the day survives: two times on one day give the
 * same fields. `leaf.type` is `issue.transitioned` (the closed leaf-type union is protected), and the id and digest mark it.
 */
export function completionLeafFields(
  milestoneRef: string,
  resolvedAt: number,
  actorHash: string,
  sha248: (s: string) => bigint,
): CompletionLeafFields {
  const day = dayStart(resolvedAt);
  return {
    type: 'issue.transitioned',
    subject: milestoneRef,
    actorHash,
    sourceAt: day,
    sourceId: completionSourceId(milestoneRef),
    digest: sha248(completionDigestText(milestoneRef, day)).toString(),
  };
}

/**
 * Whether `leaf` is an acceptable completion of `milestoneRef` for a receiver whose plan was taken at `planAt`, in a head signed
 * at `headAt`. Order: the leaf first (a wrong leaf is named as one), then its date. Accepts exactly COMPLETION_WINDOW_DAYS days.
 */
export function checkCompletionLeaf(
  leaf: Leaf,
  milestoneRef: string,
  planAt: number,
  headAt: number,
  sha248: (s: string) => bigint,
): CompletionCheck {
  const ok =
    leaf.type === 'issue.transitioned' &&
    leaf.subject === milestoneRef &&
    leaf.sourceId === completionSourceId(milestoneRef) &&
    leaf.digest === sha248(completionDigestText(milestoneRef, leaf.sourceAt)).toString();
  if (!ok) return { ok: false, reason: 'wrong-leaf' };
  if (!Number.isSafeInteger(leaf.sourceAt) || leaf.sourceAt !== dayStart(leaf.sourceAt)) return { ok: false, reason: 'not-a-day' };
  const offset = (leaf.sourceAt - dayStart(planAt)) / DAY_MS;
  if (offset < 0) return { ok: false, reason: 'before-plan' };
  if (offset >= COMPLETION_WINDOW_DAYS) return { ok: false, reason: 'outside-window' };
  if (leaf.sourceAt > headAt) return { ok: false, reason: 'after-head' };
  return { ok: true, day: leaf.sourceAt };
}
