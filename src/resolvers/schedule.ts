// The supplier's side of the schedule bound (flow §5, D-31, D-34). The backend reads the Jira graph (ids, estimates and
// links only), builds the padded task list, commits to it with a Poseidon chain and appends the commitment to the
// witness log. The browser proves with the salt; the proof then leaves through `resolvers/proof`.
import {
  BOUND_CIRCUIT,
  MAX_TASKS,
  WORKDAY_HOURS,
  buildGraph,
  commit,
  ulid,
  upstreamKeysIn,
  withUpstreamDays,
  type BoundCircuit,
  type Edge,
  type IssueInput,
  type OrgId,
  type ResolverRequest,
  type ResolverResponse,
  type Task,
} from '@veil/core';
import { poseidonChain, sha248 } from '@veil/crypto';
import type { CallContext, Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K, isOrg } from '../state/keys';
import { activePartner, listPartners } from '../state/partners';
import { recordCrossing } from '../state/records';
import { upstreamDays, upstreamView } from '../state/upstream';
import { enqueueAndFlush } from '../transport/outbox';
import { actorHashOf, appendToLog, currentHead, inclusionFor } from './log';

const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,15}-[0-9]{1,9}$/;
const DECIMAL_RE = /^[0-9]{1,78}$/;
/**
 * CONFIG-GAP (security review p1): no document gives a number. A supplier's milestones are issues in its own Jira, so a
 * customer asking about hundreds over one pairing is generous. Without a cap a paired partner stores one record per
 * decimal it invents, at the inbound rate, and the daily heartbeat and `partner.list` read them all back.
 */
const MAX_BOUND_REQUESTS_PER_PARTNER = 256;

export interface Snap {
  v: 1;
  id: string;
  issueKey: string;
  milestoneRef: string;
  milestoneIdx: number;
  tasks: Task[];
  edges: Edge[];
  /** Commitment blinding value, decimal. Private to this site and its browser. */
  salt: string;
  commitment: string;
  /** P1 item 3: the circuit `commitment` is for. Absent in records written before it existed: 'parallel'. */
  circuit?: BoundCircuit;
  logSeq?: number;
  checkedAt?: number;
  /** Two hops: the stored sub-supplier proof whose date stands in for one task of this plan. `schedule.submit` forwards it. */
  upstream?: { proofId: string };
}

export const loadSnap = (deps: Deps, id: string): Promise<Snap | undefined> =>
  deps.store.get<Snap>(K.snap(id));

/** A milestone reference as the circuit sees it: a decimal field element. A plain issue key is hashed to one. */
export function normalizeRef(ref: string): string {
  if (DECIMAL_RE.test(ref)) return ref;
  if (ISSUE_KEY_RE.test(ref)) return sha248(ref).toString();
  throw new Error('schedule: the milestone reference is neither an issue key nor a number');
}

/**
 * Walks "is blocked by" links upstream from the milestone, skipping finished work. Reads ids, estimates and (P1) the
 * assignee's account id, which buildGraph turns into a small number; the id itself is neither stored nor sent.
 * `as` is whose permissions the reads run under (SEC-05). An issue that cannot be read stops the walk: leaving it out
 * would make the plan smaller than it is, and the proof would then vouch for a looser bound than the real plan has.
 */
export async function collectIssues(
  deps: Deps,
  milestone: string,
  as: 'app' | 'user',
  /** Two hops: issue key to the working days a verified sub-supplier date gives it, in place of its estimate. */
  upstream: ReadonlyMap<string, number> = new Map(),
): Promise<IssueInput[]> {
  const open = new Map<string, { remainingDays: number | null; blockedBy: string[]; assignee: string | null }>();
  const queue = [milestone];
  const seen = new Set<string>(queue);
  // ponytail: one Jira read per issue, sequential; at most MAX_TASKS + 1 reads. Batch with JQL if it is ever slow.
  while (queue.length > 0 && open.size <= MAX_TASKS) {
    const key = queue.shift() as string;
    const facts = await deps.platform.jira.getIssue(key, as);
    if (facts === undefined) throw new Error(`schedule: ${key} is in the plan but cannot be read by you`);
    if (facts.resolved) continue;
    const days = facts.remainingSeconds === null ? null : facts.remainingSeconds / (WORKDAY_HOURS * 3600);
    open.set(key, { remainingDays: days, blockedBy: facts.blockedBy, assignee: facts.assignee ?? null });
    for (const b of facts.blockedBy) {
      if (seen.has(b)) continue;
      seen.add(b);
      queue.push(b);
    }
  }
  const blocks = new Map<string, string[]>();
  for (const [key, v] of open)
    for (const b of v.blockedBy) if (open.has(b)) blocks.set(b, [...(blocks.get(b) ?? []), key]);
  const issues = [...open].map(([key, v]) => ({
    key,
    remainingDays: v.remainingDays,
    blocks: blocks.get(key) ?? [],
    assignee: v.assignee,
  }));
  return withUpstreamDays(issues, upstream);
}

/** `schedule.snapshot`: build and store the padded graph and its commitment; return what the browser proves with. */
export async function scheduleSnapshot(
  deps: Deps,
  req: ResolverRequest<'schedule.snapshot'>,
  ctx: CallContext,
): Promise<ResolverResponse<'schedule.snapshot'>> {
  if (!ISSUE_KEY_RE.test(req.milestone)) throw new Error('schedule: the milestone must be an issue key');
  // SEC-05: read as the person who asked, so a plan cannot be built from issues they may not see.
  const view = await upstreamView(deps);
  const dates = upstreamDays(view);
  const issues = await collectIssues(deps, req.milestone, ctx.accountId === undefined ? 'app' : 'user', dates);
  // Two hops. A task that waits on a sub-supplier takes that date, not this site's own guess; when the date is too old to
  // use, the plan is not made, so a stale date is never quietly replaced by an estimate the supplier would like better.
  const old = issues.find((i) => view.notCurrent.has(i.key));
  if (old !== undefined)
    throw new Error(`schedule: the date from a sub-supplier for ${old.key} is out of date; ask for a new one first`);
  const used = upstreamKeysIn(issues, dates);
  if (used.length > 1) throw new Error('schedule: more than one sub-supplier date feeds this plan; Veil sends one');
  const usedProof = used[0] === undefined ? undefined : view.live.get(used[0]);
  const graph = buildGraph(issues, req.milestone);
  if ('error' in graph) throw new Error(`schedule: ${graph.error}`);

  const id = ulid(deps.now(), deps.rand(10));
  const milestoneRef = sha248(req.milestone).toString();
  const salt = BigInt(`0x${Array.from(deps.rand(16), (b) => b.toString(16).padStart(2, '0')).join('')}`);
  // P1 item 3: the staffed circuit also commits the person on each task (witness.ts); the browser proves for this one.
  const circuit = BOUND_CIRCUIT;
  const commitment = commit(
    poseidonChain,
    salt,
    BigInt(milestoneRef),
    graph.milestoneIdx,
    graph.tasks,
    graph.edges,
    circuit,
  ).toString();
  const snap: Snap = {
    v: 1,
    id,
    issueKey: req.milestone,
    milestoneRef,
    milestoneIdx: graph.milestoneIdx,
    tasks: graph.tasks,
    edges: graph.edges,
    salt: salt.toString(),
    commitment,
    circuit,
    ...(usedProof === undefined ? {} : { upstream: { proofId: usedProof.id } }),
  };
  await deps.store.set(K.snap(id), snap);
  return {
    tasks: graph.tasks,
    edges: graph.edges,
    snapshotId: id,
    salt: snap.salt,
    milestoneRef,
    milestoneIdx: graph.milestoneIdx,
    circuit,
    // buildGraph keeps the first occurrence of each key, in issue order: the same order as `tasks`.
    keys: [...new Set(issues.map((i) => i.key))],
  };
}

/** `schedule.commit`: append the commitment to the witness log and return the head and proof that include it. */
export async function scheduleCommit(
  deps: Deps,
  req: ResolverRequest<'schedule.commit'>,
  ctx: CallContext,
): Promise<ResolverResponse<'schedule.commit'>> {
  const snap = await loadSnap(deps, req.snapshotId);
  if (snap === undefined) throw new Error('schedule: unknown snapshot');
  let seq = snap.logSeq;
  if (seq === undefined) {
    const me = await siteIdentity(deps);
    const leaf = await appendToLog(deps, {
      type: 'snapshot.schedule',
      subject: snap.id,
      actorHash: actorHashOf(me.salt, ctx.accountId ?? 'unknown'),
      sourceAt: deps.now(),
      sourceId: snap.id,
      digest: snap.commitment,
    });
    seq = leaf.seq;
    await deps.store.set(K.snap(snap.id), { ...snap, logSeq: seq });
  }
  const head = await currentHead(deps);
  return { head, inclusion: await inclusionFor(deps, seq, head.size) };
}

/**
 * `schedule.refresh`: the plan was re-read and the step is the one already sent; nothing is sent. The snapshot stays the
 * one to prove, and any bound that was sent from it counts as checked now: a "refresh due" mark is cleared and the daily
 * check waits a full cadence (flow §6.1).
 */
export async function scheduleRefresh(
  deps: Deps,
  req: ResolverRequest<'schedule.refresh'>,
): Promise<ResolverResponse<'schedule.refresh'>> {
  const snap = await loadSnap(deps, req.snapshotId);
  if (snap === undefined || snap.logSeq === undefined) return { ok: false };
  const now = deps.now();
  await deps.store.set(K.snap(snap.id), { ...snap, checkedAt: now });
  for (const partner of await listPartners(deps)) {
    for (const { ref, rec } of await listBoundRequestsIn(deps, partner.id)) {
      if (rec.sent?.snapshotId !== snap.id) continue;
      await saveBoundRequestIn(deps, partner.id, ref, { ...withoutStale(rec), checkedAt: now });
    }
  }
  return { ok: true };
}

/**
 * A bound request, on either side of the relationship. The two sides use different key prefixes, so a site that plays
 * both roles, like the guided demo, keeps two records. Fields are optional by side:
 *  - customer: `answeredBy`, `answeredAt`, `lastDays`. The request stays open after an answer (design-doc B6 to B8): a
 *    later proof is accepted when it is about a newer plan than the one answered; the same or an older one is a replay.
 *  - supplier: `sent`, `checkedAt`, `stale`. The daily check compares the plan with what was sent (`triggers/bound-check`).
 */
export interface BoundRequest {
  v: 1;
  issueKey: string;
  /** When the request was made (customer side) or received (supplier side), on that site's clock. */
  at: number;
  /** Customer side: the proof last accepted for this request. */
  answeredBy?: string;
  /** Customer side: when the plan behind that proof was taken (`leaf.sourceAt`, committed in the log). */
  answeredAt?: number;
  /** Customer side: the step that proof gave, so the next one can say what changed. */
  lastDays?: number;
  /** Supplier side: the proof last sent for this request. */
  sent?: { snapshotId: string; milestone: string; days: number; at: number };
  /** Supplier side: when the daily check last read the plan for it. */
  checkedAt?: number;
  /** Supplier side: the check found the plan no longer fits `sent.days`; `since` is the first check that did. */
  stale?: { since: number; told: boolean };
  /**
   * Supplier side (P2): the milestone was found resolved. `seq` is the completion leaf in this site's log (written once),
   * `day` its UTC day. `waiting`: the notice could not be paid for yet; `sent`: charged and queued; `late`: the day is outside
   * the window a notice may name, so only the leaf exists. A new proof for the milestone replaces the whole record.
   */
  completion?: { seq: number; day: number; state: 'waiting' | 'sent' | 'late'; noticeId?: string };
  /** Customer side (P2): the completion notice last accepted. `seq` orders them: a notice must be newer than this one. */
  completedBy?: { noticeId: string; seq: number; day: number; headSize: number; receivedAt: number };
}

/** A copy without the "refresh due" mark. */
export function withoutStale(rec: BoundRequest): BoundRequest {
  const rest = { ...rec };
  delete rest.stale;
  return rest;
}

/** `schedule.request`: the customer asks a supplier for a bound on a milestone, linked to the customer's own issue. */
export async function scheduleRequest(
  deps: Deps,
  req: ResolverRequest<'schedule.request'>,
): Promise<ResolverResponse<'schedule.request'>> {
  if (!isOrg(req.partner) || !ISSUE_KEY_RE.test(req.issueKey))
    throw new Error('schedule: bad partner or issue');
  const ref = normalizeRef(req.milestoneRef);
  await activePartner(deps, req.partner);
  const rec: BoundRequest = { v: 1, issueKey: req.issueKey, at: deps.now() };
  await deps.store.set(K.boundReqOut(req.partner, ref), rec);
  await recordCrossing(deps, req.partner, { kind: 'bound', ref, costBits: 0 });
  await enqueueAndFlush(deps, req.partner, {
    type: 'control',
    op: 'bound-request',
    data: { milestoneRef: ref, issueKey: req.issueKey },
  });
  return { ok: true };
}

/** A bound request arrived (supplier side). The customer's issue key names the ticket the bound is charged to. */
export async function handleBoundRequest(
  deps: Deps,
  from: OrgId,
  data: Record<string, unknown>,
): Promise<boolean> {
  const { milestoneRef, issueKey } = data;
  if (typeof milestoneRef !== 'string' || !DECIMAL_RE.test(milestoneRef)) return false;
  if (typeof issueKey !== 'string' || !ISSUE_KEY_RE.test(issueKey)) return false;
  const known = (await loadBoundRequestIn(deps, from, milestoneRef)) !== undefined;
  if (!known && (await listBoundRequestsIn(deps, from)).length >= MAX_BOUND_REQUESTS_PER_PARTNER) return false;
  const rec: BoundRequest = { v: 1, issueKey, at: deps.now() };
  await deps.store.set(K.boundReqIn(from, milestoneRef), rec);
  await recordCrossing(deps, from, { kind: 'bound', ref: milestoneRef, costBits: 0 });
  return true;
}

export const loadBoundRequestIn = (deps: Deps, from: OrgId, ref: string): Promise<BoundRequest | undefined> =>
  deps.store.get<BoundRequest>(K.boundReqIn(from, ref));

export const loadBoundRequestOut = (deps: Deps, to: OrgId, ref: string): Promise<BoundRequest | undefined> =>
  deps.store.get<BoundRequest>(K.boundReqOut(to, ref));

/** Supplier side: every request this partner made of this site, with the milestone reference each is keyed by. */
export async function listBoundRequestsIn(
  deps: Deps,
  from: OrgId,
): Promise<{ ref: string; rec: BoundRequest }[]> {
  const prefix = K.boundReqIn(from, '');
  return (await deps.store.list<BoundRequest>(prefix)).map((r) => ({ ref: r.key.slice(prefix.length), rec: r.value }));
}

export const saveBoundRequestIn = (deps: Deps, from: OrgId, ref: string, rec: BoundRequest): Promise<void> =>
  deps.store.set(K.boundReqIn(from, ref), rec);

/**
 * SEC-06: a proof has answered the request. The request stays open for a newer plan (B6 to B8); a proof about this plan
 * or an older one is a replay and is refused. `at` is the plan's own day, from the leaf the head commits to.
 */
export const markBoundAnswered = (
  deps: Deps,
  to: OrgId,
  ref: string,
  asked: BoundRequest,
  answer: { proofId: string; at: number; days: number },
): Promise<void> =>
  deps.store.set(K.boundReqOut(to, ref), {
    ...asked,
    answeredBy: answer.proofId,
    answeredAt: answer.at,
    lastDays: answer.days,
  });
