// Evidence-backed completion, both sites (P2; docs/plans/p2-evidence-completion.md).
//   Supplier (`completeSent`, called by the daily check when the milestone it sent a date for is resolved): writes one leaf
//   to its own witness log, charges the notice before it leaves (P-6, no refund), records the crossing, and sends the leaf
//   with its inclusion path against a head it signed. Only the UTC day of the resolution is in the leaf.
//   Customer (`handleCompletion`, reached from `handleProof` because the notice rides the `proof` envelope, so `inbound.ts`
//   and its acceptance order are untouched): the head is pinned like any other (P-10), the leaf must be in that pinned log,
//   and its day must be one the charge covers. What it holds afterwards is "the supplier's log records completion on D",
//   which is not a statement that the work was done or delivered.
import {
  COST_COMPLETION_BITS,
  ProbeError,
  charge,
  checkCompletionLeaf,
  completionLeafFields,
  isUlid,
  ulid,
  type CompletionNotice,
  type CompletionNoticeRejection,
  type Head,
  type Leaf,
  type OrgId,
} from '@veil/core';
import { sha248 } from '@veil/crypto';
import { isoOf, type Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K } from '../state/keys';
import { loadAccounts, saveRecorded } from '../state/ledger';
import { getFlag, getPartner } from '../state/partners';
import { recordCrossing } from '../state/records';
import { completionComment } from '../text';
import { asConsistency, asHead, asInclusion, asLeaf } from '../transport/body';
import { enqueueAndFlush } from '../transport/outbox';
import { checkDisclosureAgainstPin } from './disclosure';
import { acceptPartnerHead, actorHashOf, appendToLog, consistencyFor, currentHead, inclusionFor, leafAt } from './log';
import { loadBoundRequestOut, loadSnap, saveBoundRequestIn, type BoundRequest } from './schedule';

export type CompletionState = NonNullable<BoundRequest['completion']>['state'];

const DEC = /^(0|[1-9][0-9]*)$/;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Field-by-field validation of a notice from another company. Undefined means: refuse, run nothing else. */
export function asCompletion(v: unknown): CompletionNotice | undefined {
  if (!isObj(v) || v['kind'] !== 'completion') return undefined;
  const { id, milestoneRef } = v;
  const head = asHead(v['head']);
  const leaf = asLeaf(v['leaf']);
  const inclusion = asInclusion(v['inclusion']);
  const consistency = v['consistency'] === undefined ? undefined : asConsistency(v['consistency']);
  if (typeof id !== 'string' || !isUlid(id)) return undefined;
  if (typeof milestoneRef !== 'string' || milestoneRef.length > 80 || !DEC.test(milestoneRef)) return undefined;
  if (!head || !leaf || !inclusion || (v['consistency'] !== undefined && !consistency)) return undefined;
  return { kind: 'completion', id, milestoneRef, head, leaf, inclusion, ...(consistency === undefined ? {} : { consistency }) };
}

/**
 * The notice for `leaf`, from this site's own log (never from anything the browser sent): the newest head, the leaf's path in
 * it, and a consistency proof from the head this partner was last sent. Writes nothing but, at most, a new signed head.
 */
export async function buildNotice(deps: Deps, to: OrgId, milestoneRef: string, leaf: Leaf): Promise<CompletionNotice> {
  const head = await currentHead(deps);
  const sent = await deps.store.get<Head>(K.sentHead(to));
  return {
    kind: 'completion',
    id: ulid(deps.now(), deps.rand(10)),
    milestoneRef,
    head,
    leaf,
    inclusion: await inclusionFor(deps, leaf.seq, head.size),
    ...(sent !== undefined && sent.size < head.size ? { consistency: await consistencyFor(deps, sent.size, head.size) } : {}),
  };
}

/** The day of the plan the customer was shown, from the log leaf of the snapshot that was sent (the same leaf its proof carried). */
async function planAtOf(deps: Deps, snapshotId: string): Promise<number | undefined> {
  const seq = (await loadSnap(deps, snapshotId))?.logSeq;
  return seq === undefined ? undefined : (await leafAt(deps, seq))?.sourceAt;
}

/**
 * The milestone `rec.sent` was about is resolved (at `resolvedAt`, epoch ms). Safe to call on every check: the leaf is written
 * once (a crash between the write and the save can leave one extra leaf, which is harmless history), a notice is charged once,
 * and a finished record is returned as it is. `rec` is saved on every path, so its `checkedAt` holds the cadence.
 *   `late`    the day is outside the window a notice may name: the leaf is the whole record, nothing is sent or charged.
 *   `waiting` the budget cannot cover the notice yet: tried again at the next check; the owner can raise the budget.
 */
export async function completeSent(
  deps: Deps,
  partner: OrgId,
  ref: string,
  rec: BoundRequest,
  resolvedAt: number,
): Promise<CompletionState> {
  const sent = rec.sent;
  if (sent === undefined) throw new Error('completion: nothing was sent for this request');
  if (rec.completion?.state === 'sent' || rec.completion?.state === 'late') return rec.completion.state;

  let done = rec.completion;
  let leaf: Leaf | undefined;
  if (done === undefined) {
    const me = await siteIdentity(deps);
    // A time a little ahead of this clock (Jira's clock, not ours) would name a day the head cannot yet hold: clamp it.
    const fields = completionLeafFields(ref, Math.min(resolvedAt, deps.now()), actorHashOf(me.salt, 'veil:heartbeat'), sha248);
    leaf = await appendToLog(deps, fields);
    done = { seq: leaf.seq, day: leaf.sourceAt, state: 'waiting' };
    await saveBoundRequestIn(deps, partner, ref, { ...rec, completion: done });
  } else {
    leaf = await leafAt(deps, done.seq);
    if (leaf === undefined) throw new Error('completion: the leaf recorded for this milestone is missing from the log');
  }

  const planAt = await planAtOf(deps, sent.snapshotId);
  if (planAt === undefined || !checkCompletionLeaf(leaf, ref, planAt, deps.now(), sha248).ok) {
    await saveBoundRequestIn(deps, partner, ref, { ...rec, completion: { ...done, state: 'late' } });
    deps.log('completion.late', { partner });
    return 'late';
  }

  // Everything that can fail without cost comes first, so a failure here charges nothing.
  const notice = await buildNotice(deps, partner, ref, leaf);
  const scope = `ticket:${rec.issueKey}`;
  let recorded;
  try {
    recorded = charge(await loadAccounts(deps, partner, scope), COST_COMPLETION_BITS, notice.id, isoOf(deps.now()), 'bound');
  } catch (e) {
    if (!(e instanceof ProbeError)) throw e;
    await saveBoundRequestIn(deps, partner, ref, { ...rec, completion: done });
    deps.log('completion.waiting', { partner });
    return 'waiting';
  }
  await saveRecorded(deps, partner, scope, recorded);
  await recordCrossing(deps, partner, { kind: 'completion', ref: notice.id, costBits: COST_COMPLETION_BITS });
  await deps.store.set(K.sentHead(partner), notice.head);
  await saveBoundRequestIn(deps, partner, ref, { ...rec, completion: { ...done, state: 'sent', noticeId: notice.id } });
  await enqueueAndFlush(deps, partner, { type: 'proof', scope, proof: notice });
  return 'sent';
}

/**
 * A notice this site refused (owner decision 2026-12-18, after item 83 did the same for a verified date): a log line, and a row in
 * this site's own Inspector, kind `completion-rejected`, local, with the reason from the closed list. The row is this site's
 * record only: the caller returns false, which the inbound handler answers like any other accepted envelope, so the sender
 * learns nothing (SEC-08). Nothing is charged: the receiver of a notice never is. `id` is the sender's notice id when the body
 * could be read (a ULID, checked by `asCompletion`); otherwise a local one, never text from the body.
 */
async function reject(deps: Deps, from: OrgId, id: string | undefined, rejected: CompletionNoticeRejection): Promise<false> {
  deps.log('completion.rejected', { partner: from, reason: rejected });
  await recordCrossing(deps, from, {
    kind: 'completion-rejected',
    ref: id ?? ulid(deps.now(), deps.rand(10)),
    costBits: 0,
    rejectedCompletion: rejected,
  });
  return false;
}

/** Customer side. True when the notice was verified and recorded; false for anything else, with a row and a reason in the log. */
export async function handleCompletion(deps: Deps, from: OrgId, raw: unknown): Promise<boolean> {
  const n = asCompletion(raw);
  const partner = await getPartner(deps, from);
  // No Inspector to list it in, and `acceptEnvelope` has already refused a sender that is not an active partner.
  if (partner === undefined) return false;
  if (n === undefined) return reject(deps, from, undefined, 'malformed');
  if ((await getFlag(deps, from)) !== undefined) return reject(deps, from, n.id, 'partner-flagged');
  const asked = await loadBoundRequestOut(deps, from, n.milestoneRef);
  // Never asked, or asked and not yet answered: there is no plan day to count the window from.
  if (asked === undefined || asked.answeredAt === undefined) return reject(deps, from, n.id, 'not-answered');
  if (asked.completedBy !== undefined && n.leaf.seq <= asked.completedBy.seq) return reject(deps, from, n.id, 'already-held');
  if (n.head.org !== partner.id) return reject(deps, from, n.id, 'wrong-log');
  const headAt = Date.parse(n.head.at);
  if (Number.isNaN(headAt)) return reject(deps, from, n.id, 'bad-head-time');
  const pin = await acceptPartnerHead(deps, from, n.head, n.consistency); // signature, then the pin (P-10)
  if (!pin.ok) return reject(deps, from, n.id, `head-${pin.reason}`);
  const held = await checkDisclosureAgainstPin(deps, from, { leaf: n.leaf, inclusion: n.inclusion });
  if (!held.ok) return reject(deps, from, n.id, held.reason);
  const verdict = checkCompletionLeaf(n.leaf, n.milestoneRef, asked.answeredAt, headAt, sha248);
  if (!verdict.ok) return reject(deps, from, n.id, verdict.reason);

  const day = isoOf(verdict.day).slice(0, 10);
  await recordCrossing(deps, from, {
    kind: 'completion',
    ref: n.id,
    costBits: COST_COMPLETION_BITS,
    verifiedCompletion: { issueKey: asked.issueKey, milestoneRef: n.milestoneRef, day, seq: n.leaf.seq, headSize: n.head.size },
  });
  try {
    // VERIFY IN FORGE (U-04): the same comment write as a verified date's note (scope write:jira-work, ADF body).
    await deps.platform.jira.addComment(asked.issueKey, completionComment(day));
  } catch {
    deps.log('completion.comment_failed', { notice: n.id }); // a missing scope must not undo a valid record
  }
  // Last, like `markBoundAnswered`: a crash before this line lets the sender's retry run the whole handler again.
  await deps.store.set(K.boundReqOut(from, n.milestoneRef), {
    ...asked,
    completedBy: { noticeId: n.id, seq: n.leaf.seq, day: verdict.day, headSize: n.head.size, receivedAt: deps.now() },
  } satisfies BoundRequest);
  return true;
}
