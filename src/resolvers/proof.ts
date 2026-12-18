// The schedule bound proof, both directions (technical-doc §5.11, D-34, D-35).
//   Supplier (`schedule.submit`): the browser proved with the salt; the backend rebuilds the head, the leaf and the
//   inclusion path from its own log (it never trusts the browser's), checks the proof itself, charges the bound to the
//   customer's ticket account, and only then sends it.
//   Customer (`handleProof`): checks in D-34 order, cheapest and most decisive first; the Groth16 check is last.
import {
  COST_BOUND_BITS,
  HEAD_MAX_AGE_MS,
  LADDER_DAYS,
  MIN_PROOF_GAP_MS,
  ProbeError,
  asInclusion,
  asLeaf,
  boundCoversUpstream,
  charge,
  ulid,
  verifyInclusion,
  type BoundProof,
  type ConsistencyProof,
  type Head,
  type Leaf,
  type OrgId,
  type Partner,
  type ProofCheapRejection,
  type ProofGrothRejection,
  type ProofRejection,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import { hashNode, orgIdOf, unhex } from '@veil/crypto';
import { isoOf, type Deps } from '../deps';
import { publishVerifiedBound } from '../graph/publish';
import { isId, isOrg } from '../state/keys';
import { K } from '../state/keys';
import { loadAccounts, saveRecorded } from '../state/ledger';
import { activePartner, getFlag, getPartner } from '../state/partners';
import { recordCrossing } from '../state/records';
import { UPSTREAM_MAX_AGE_MS } from '../state/upstream';
import { asConsistency, asHead } from '../transport/body';
import { circuitOfId } from '../store/vkey';
import { boundChangedComment, boundComment } from '../text';
import { enqueueAndFlush } from '../transport/outbox';
import { handleCompletion } from './completion';
import { receiveClosure } from './closure';
import { acceptPartnerHead, consistencyFor, currentHead, headSigOk, inclusionFor, leafAt, leafHashOf } from './log';
import {
  type BoundRequest,
  loadBoundRequestIn,
  loadBoundRequestOut,
  loadSnap,
  markBoundAnswered,
  saveBoundRequestIn,
} from './schedule';

/**
 * A sub-supplier's proof forwarded inside the supplier's own (two hops, roadmap §2.2 #7, D-20). `proof` is exactly what the
 * supplier received and verified, with no `upstream` of its own: more than two hops is not a valid body. `signKey` is the
 * sub-supplier's Ed25519 public key, hex; its hash is `proof.head.org`, so a key cannot be swapped for another and the
 * receiver names the sub-supplier by that id only. No name and no address travel.
 */
export interface UpstreamProof {
  proof: WireBoundProof;
  signKey: string;
}

/** What goes on the wire: the core `BoundProof` plus the leaf and a consistency proof, which D-34's checks need. */
export interface WireBoundProof extends BoundProof {
  leaf: Leaf;
  consistency?: ConsistencyProof;
  upstream?: UpstreamProof;
}

// The circuit's public signals come out in this order (circuits/schedule_bound_main.circom, and the same order in
// circuits/schedule_bound_staffed_main.circom, P1 item 3). Checked against a real
// proof in test/circuits/backend.verify.test.ts (2026-12-17); drop this note once handover.md records that run.
const SIG = { commitment: 0, milestoneRef: 1, milestoneIdx: 2, boundDays: 3 } as const;

const DEC = /^(0|[1-9][0-9]*)$/;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isDec = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && DEC.test(v);
const KEY_RE = /^[0-9a-f]{64}$/;

/** `nested`: the proof is itself an `upstream`, which may not have one of its own. */
function asWire(v: unknown, nested: boolean): WireBoundProof | undefined {
  if (!isObj(v)) return undefined;
  const head = asHead(v['head']);
  const snapshotLeaf = asInclusion(v['snapshotLeaf']);
  const leaf = asLeaf(v['leaf']);
  const consistency = v['consistency'] === undefined ? undefined : asConsistency(v['consistency']);
  const { id, circuitId, commitment, boundDays, proof, publicSignals } = v;
  if (!head || !snapshotLeaf || !leaf || (v['consistency'] !== undefined && !consistency)) return undefined;
  // The id becomes the storage key `proof:<id>` and the Inspector reference, so it must be the ULID `schedule.submit` makes.
  if (!isId(id) || typeof circuitId !== 'string' || !/^[0-9a-f]{64}$/.test(circuitId)) return undefined;
  if (!isDec(commitment) || !isCount(boundDays) || !isObj(proof)) return undefined;
  if (!Array.isArray(publicSignals) || publicSignals.length !== 4 || !publicSignals.every(isDec))
    return undefined;
  let upstream: UpstreamProof | undefined;
  if (v['upstream'] !== undefined) {
    const u = v['upstream'];
    if (nested || !isObj(u)) return undefined;
    const inner = asWire(u['proof'], true);
    const key = u['signKey'];
    if (inner === undefined || typeof key !== 'string' || !KEY_RE.test(key)) return undefined;
    upstream = { proof: inner, signKey: key };
  }
  const wire: WireBoundProof = {
    id,
    circuitId,
    head,
    snapshotLeaf,
    leaf,
    commitment,
    boundDays,
    proof,
    publicSignals: publicSignals as string[],
  };
  return { ...wire, ...(consistency === undefined ? {} : { consistency }), ...(upstream === undefined ? {} : { upstream }) };
}

/** Field-by-field validation of a proof from another company. Undefined means: refuse, run nothing else. */
export const asWireProof = (v: unknown): WireBoundProof | undefined => asWire(v, false);

// A failed check names its reason from the closed list `ProofRejection` (core): it is logged, and the customer's Inspector
// lists it (D-138, B-52), so it is never a string made from anything the sender sent.
type Pass = { ok: true; boundDays: number };
export type ProofCheck = Pass | { ok: false; reason: ProofRejection };
const bad = <R extends ProofRejection>(reason: R): { ok: false; reason: R } => ({ ok: false, reason });

/**
 * D-34 steps 3 to 6, the cheap ones. `expectedRef` is the milestone that was asked about: absent for a sub-supplier's proof,
 * which answers a question this site never asked (the receiver does not know its milestone). `askedAt` is when the request
 * this proof answers was made, on this site's clock (SEC-06); `maxAgeMs` is how old the plan it is about may be.
 */
function checkCheap(
  deps: Deps,
  p: WireBoundProof,
  expectedRef: string | undefined,
  askedAt: number,
  maxAgeMs: number,
): Pass | { ok: false; reason: ProofCheapRejection } {
  const { head, leaf, snapshotLeaf: inclusion } = p;
  // 3. the leaf is in the log the head commits to
  if (inclusion.seq !== leaf.seq || inclusion.size !== head.size) return bad('inclusion-mismatch');
  if (!verifyInclusion(leafHashOf(leaf), inclusion, BigInt(head.root), hashNode))
    return bad('leaf-not-in-log');
  // 4. it is a schedule snapshot, and it is the one the proof is about
  if (leaf.type !== 'snapshot.schedule' || leaf.digest !== p.commitment)
    return bad('leaf-is-not-the-commitment');
  if (p.publicSignals[SIG.commitment] !== p.commitment) return bad('commitment-mismatch');
  // 4b. it is fresh (SEC-06): taken after the question was asked, and not older than a head may be. The plan's day is
  // `leaf.sourceAt`, a field of the committed leaf, so it cannot be changed without changing the log the head covers.
  if (leaf.sourceAt < askedAt) return bad('snapshot-older-than-request');
  if (Math.abs(deps.now() - leaf.sourceAt) > maxAgeMs) return bad('snapshot-too-old');
  // 5. the milestone is the one that was asked about
  if (expectedRef !== undefined && p.publicSignals[SIG.milestoneRef] !== expectedRef) return bad('wrong-milestone');
  // 6. the bound is a rung of the ladder
  const days = Number(p.publicSignals[SIG.boundDays]);
  if (!(LADDER_DAYS as readonly number[]).includes(days) || days !== p.boundDays)
    return bad('bound-not-on-ladder');
  return { ok: true, boundDays: days };
}

/** D-34 step 7: the Groth16 proof, against this site's own key for the circuit it names. */
async function checkGroth(deps: Deps, p: WireBoundProof): Promise<Pass | { ok: false; reason: ProofGrothRejection }> {
  const key = await deps.loadVkey(p.circuitId);
  if (key === undefined) return bad('no-verification-key');
  if (!key.circuitIds.includes(p.circuitId)) return bad('unknown-circuit');
  let ok: boolean;
  try {
    ok = await deps.verifyGroth16(key.vkey, p.publicSignals, p.proof);
  } catch {
    ok = false; // a proof object snarkjs cannot even read is a proof that does not verify
  }
  return ok ? { ok: true, boundDays: p.boundDays } : bad('proof-does-not-verify');
}

/**
 * Two hops: everything about a forwarded sub-supplier proof that is not the Groth16 check. This site has never paired with
 * the sub-supplier, so there is no pinned head to compare with (D-34 step 2 has nothing to check against) and no
 * consistency proof is asked for: each forwarded head is checked on its own. What is checked is that the key names the org
 * (no swap), the head is signed by it, the proof is not the sender's own, its plan is in that log, fresh and on the ladder,
 * and that the sender's date is not earlier than the one it says it includes.
 */
function checkUpstreamCheap(deps: Deps, own: WireBoundProof, up: UpstreamProof): ProofCheck {
  const t = up.proof;
  if (orgIdOf(unhex(up.signKey)) !== t.head.org) return bad('upstream-key-mismatch');
  if (t.head.org === own.head.org) return bad('upstream-is-sender');
  if (!headSigOk(up.signKey, t.head)) return bad('upstream-bad-signature');
  const cheap = checkCheap(deps, t, undefined, 0, UPSTREAM_MAX_AGE_MS);
  if (!cheap.ok) return bad(`upstream-${cheap.reason}`);
  return boundCoversUpstream(own.boundDays, cheap.boundDays) ? cheap : bad('upstream-later-than-own');
}

/**
 * D-34 steps 3 to 7, with the sub-supplier's proof when there is one. Cheapest and most decisive first: the cheap checks
 * of both proofs, then the Groth16 checks. Used by the customer on receipt and by the supplier on its own proof before it
 * charges. The sub-supplier's proof is checked again at the supplier, so a date the receiver would refuse is not sent.
 */
async function checkContents(
  deps: Deps,
  p: WireBoundProof,
  expectedRef: string,
  askedAt: number,
): Promise<ProofCheck> {
  const cheap = checkCheap(deps, p, expectedRef, askedAt, HEAD_MAX_AGE_MS);
  if (!cheap.ok) return cheap;
  if (p.upstream !== undefined) {
    const up = checkUpstreamCheap(deps, p, p.upstream);
    if (!up.ok) return up;
  }
  const own = await checkGroth(deps, p);
  if (!own.ok || p.upstream === undefined) return own;
  const up = await checkGroth(deps, p.upstream.proof);
  return up.ok ? own : bad(`upstream-${up.reason}`);
}

/** Customer side, D-34 in full: head signature, pin with consistency, then `checkContents`. */
export async function verifyBoundProof(
  deps: Deps,
  partner: Partner,
  p: WireBoundProof,
  expectedRef: string,
  askedAt: number,
): Promise<ProofCheck> {
  if (p.head.org !== partner.id) return bad('wrong-log');
  const pin = await acceptPartnerHead(deps, partner.id, p.head, p.consistency); // 1 (signature) and 2 (pin)
  if (!pin.ok) return bad(`head-${pin.reason}`);
  return checkContents(deps, p, expectedRef, askedAt);
}

/**
 * What is kept to be forwarded: the proof without a sub-supplier of its own (a forward is never more than two hops) and
 * without its consistency proof (the next receiver has no pin to link it to, and it says how big the sender's log was).
 */
function forwardable(p: WireBoundProof): WireBoundProof {
  const copy = { ...p };
  delete copy.upstream;
  delete copy.consistency;
  return copy;
}

export interface StoredProof {
  v: 1;
  id: string;
  partner: OrgId;
  boundDays: number;
  milestoneRef: string;
  /** The customer's own issue the bound was asked for and noted on. */
  issueKey: string;
  receivedAt: number;
  /**
   * What this site can forward to its own customer to show the date (two hops): the proof as verified here, without any
   * sub-supplier of its own, and the key its sender signs with. Absent on a proof held before two hops existed.
   */
  forward?: UpstreamProof;
  /**
   * What the verified-date file (`schedule.exportDate`) needs and `forward` leaves out. The consistency path the sender gave with
   * the proof (`forwardable` drops it, because a next receiver has no pin to link it to; this site's own export has one), the
   * sub-supplier's proof that came inside it, and the head this site had pinned for the sender before this proof, which the
   * consistency path starts from. Absent on a proof held before these were kept.
   */
  consistency?: ConsistencyProof;
  upstream?: UpstreamProof;
  earlier?: Head;
}

/** The bits one proof costs: its own ladder value, plus the sub-supplier's when one rides along (both reach the receiver). */
export const proofCostBits = (p: { upstream?: UpstreamProof | undefined }): number =>
  COST_BOUND_BITS * (p.upstream === undefined ? 1 : 2);

/**
 * Security follow-up RV-10: a supplier can build a newer plan in its own log every second, and each accepted proof is stored,
 * listed and commented. A newer proof for an open request therefore waits MIN_PROOF_GAP_MS after the last one accepted for it,
 * counted on THIS site's clock from when it stored that proof (the plan day in the leaf is the sender's own claim). The
 * first proof for a request has nothing before it, and a fresh request clears `answeredBy`.
 */
async function tooSoonAfterLast(deps: Deps, asked: BoundRequest): Promise<boolean> {
  if (asked.answeredBy === undefined) return false;
  const last = await deps.store.get<StoredProof>(K.proof(asked.answeredBy));
  return last !== undefined && deps.now() - last.receivedAt < MIN_PROOF_GAP_MS;
}

/**
 * A proof this site refused (D-138, B-52): a log line, and a row in this site's own Inspector, kind `proof-rejected`, local, with
 * the reason from the closed list. The row is the customer's record only: the caller returns false, which the inbound handler
 * answers like any other accepted envelope, so the sender learns nothing (SEC-08, AT-12). Nothing is charged: the receiver
 * of a date never is (technical-doc §5.11). `id` is the sender's proof id when the body could be read (a ULID, checked by
 * `asWire`), so an auditor can match it to the sender's own row; otherwise a local one, never text from the body.
 */
async function reject(deps: Deps, from: OrgId, id: string | undefined, rejected: ProofRejection): Promise<false> {
  deps.log('proof.rejected', { partner: from, reason: rejected });
  await recordCrossing(deps, from, { kind: 'proof-rejected', ref: id ?? ulid(deps.now(), deps.rand(10)), costBits: 0, rejected });
  return false;
}

/** A proof arrived (customer side). Checks, stores, records the crossing and notes the result on the linked issue. */
export async function handleProof(deps: Deps, from: OrgId, raw: unknown): Promise<boolean> {
  // P2: a completion notice rides this envelope type, so the acceptance order in `inbound.ts` covers it unchanged.
  if (isObj(raw) && raw['kind'] === 'completion') return handleCompletion(deps, from, raw);
  // The owner's "this exchange is closed" arrives in a proof envelope (see `resolvers/closure.ts`); it is not a bound proof.
  if (isObj(raw) && raw['kind'] === 'transcript.closed') return receiveClosure(deps, from, raw);
  const proof = asWireProof(raw);
  const partner = await getPartner(deps, from);
  // No Inspector to list it in, and `acceptEnvelope` has already refused a sender that is not an active partner.
  if (partner === undefined) return false;
  if (proof === undefined) return reject(deps, from, undefined, 'malformed');
  if ((await getFlag(deps, from)) !== undefined) return reject(deps, from, proof.id, 'partner-flagged');
  const ref = proof.publicSignals[SIG.milestoneRef] as string;
  const asked = await loadBoundRequestOut(deps, from, ref);
  if (asked === undefined) return reject(deps, from, proof.id, 'not-requested'); // never requested: nothing to attach it to
  // SEC-06 with an open request (design-doc B6 to B8): the supplier's later proofs need no new question, but each must be
  // about a plan newer than the one already answered. The same plan again, or an older one, is a replay. `leaf.sourceAt`
  // is the field `checkContents` proves is in the log the head commits to, so a forged value fails there, not here;
  // this is only the cheap early refusal before the Groth16 check. A request answered before this field existed has no
  // plan day to compare with and stays closed, as it was.
  const answeredAt = asked.answeredAt ?? (asked.answeredBy === undefined ? undefined : Infinity);
  if (answeredAt !== undefined && proof.leaf.sourceAt <= answeredAt) return reject(deps, from, proof.id, 'already-answered');
  if (await tooSoonAfterLast(deps, asked)) return reject(deps, from, proof.id, 'too-soon');
  const res = await verifyBoundProof(deps, partner, proof, ref, asked.at);
  if (!res.ok) return reject(deps, from, proof.id, res.reason);
  const stored: StoredProof = {
    v: 1,
    id: proof.id,
    partner: from,
    boundDays: res.boundDays,
    milestoneRef: ref,
    issueKey: asked.issueKey,
    receivedAt: deps.now(),
    forward: { proof: forwardable(proof), signKey: partner.signKey },
    ...(proof.consistency === undefined ? {} : { consistency: proof.consistency }),
    ...(proof.upstream === undefined ? {} : { upstream: proof.upstream }),
    ...(partner.pinnedHead === undefined ? {} : { earlier: partner.pinnedHead }), // `partner` was read before this proof moved the pin
  };
  await deps.store.set(K.proof(proof.id), stored);
  // P1 item 3: which statement this date makes. Only a pinned id gets this far in production; a test's fake id says nothing,
  // and the comment then uses the weaker, parallel wording.
  const circuit = circuitOfId(proof.circuitId);
  const sub = proof.upstream === undefined ? {} : { upstream: { days: proof.upstream.proof.boundDays, org: proof.upstream.proof.head.org } };
  // The screen reads the verified bound from this row (the resolver table is closed, D-40): it lists the newest per milestone.
  await recordCrossing(deps, from, {
    kind: 'proof',
    ref: proof.id,
    costBits: proofCostBits(proof),
    verifiedBound: { days: res.boundDays, issueKey: asked.issueKey, milestoneRef: ref, ...(circuit === undefined ? {} : { circuit }) },
    ...sub,
  });
  try {
    // VERIFY IN FORGE (U-04): the app may comment on the customer's linked issue (scope write:jira-work, ADF body).
    // The "Veil field" of design-doc B5 is not written: a custom field needs a manifest module, and an issue property
    // would be a second write to Jira that `manifest.yml` says does not happen. The comment is the visible update.
    // The day is the snapshot's own (`leaf.sourceAt`, checked above), so the reader sees which plan the bound is about.
    const asOf = isoOf(proof.leaf.sourceAt).slice(0, 10);
    const subDays = proof.upstream?.proof.boundDays;
    // B8: when the step differs from the one held before, the note says so, which is how the linked issue is flagged.
    await deps.platform.jira.addComment(
      asked.issueKey,
      asked.lastDays !== undefined && asked.lastDays !== res.boundDays
        ? boundChangedComment(res.boundDays, asked.lastDays, asOf, subDays, circuit)
        : boundComment(res.boundDays, asOf, subDays, circuit),
    );
  } catch {
    deps.log('proof.comment_failed', { proof: proof.id }); // a missing scope must not undo a valid proof
  }
  // Roadmap P1 item 5: the same facts as the comment, as a Teamwork Graph object. Never throws; skipped until an
  // administrator has connected the app. Before `markBoundAnswered`, like the comment, so a retry after a crash repeats it.
  await publishVerifiedBound(deps, {
    partner,
    milestoneRef: ref,
    boundDays: res.boundDays,
    issueKey: asked.issueKey,
    asOf: isoOf(proof.leaf.sourceAt).slice(0, 10),
    circuit: circuit ?? 'parallel',
  });
  // Last, so a crash before this line lets the sender's retry run the whole handler again; after it, a replay is refused.
  await markBoundAnswered(deps, from, ref, asked, { proofId: proof.id, at: proof.leaf.sourceAt, days: res.boundDays });
  return true;
}

/** `schedule.submit`: send the proof the browser made. The charge is written before the proof leaves (D-35). */
export async function scheduleSubmit(
  deps: Deps,
  req: ResolverRequest<'schedule.submit'>,
): Promise<ResolverResponse<'schedule.submit'>> {
  if (!isOrg(req.partner)) throw new Error('proof: bad partner');
  const partner = await activePartner(deps, req.partner);
  const b = req.proof;
  if (
    !isObj(b) ||
    !Array.isArray(b.publicSignals) ||
    b.publicSignals.length !== 4 ||
    !b.publicSignals.every(isDec) ||
    !isObj(b.proof)
  ) {
    throw new Error('proof: the proof is malformed');
  }
  if (
    typeof b.circuitId !== 'string' ||
    !/^[0-9a-f]{64}$/.test(b.circuitId) ||
    !isObj(b.snapshotLeaf) ||
    !isCount(b.snapshotLeaf['seq'])
  ) {
    throw new Error('proof: the proof is malformed');
  }
  const signals = b.publicSignals;
  const ref = signals[SIG.milestoneRef] as string;
  const asked = await loadBoundRequestIn(deps, partner.id, ref);
  if (asked === undefined) throw new Error('proof: this partner did not ask for a bound on this milestone');

  // Everything the receiver will check against is rebuilt from this site's own log, never taken from the browser.
  const seq = b.snapshotLeaf['seq'];
  const leaf = await leafAt(deps, seq);
  const snap = leaf === undefined ? undefined : await loadSnap(deps, leaf.subject);
  if (
    leaf === undefined ||
    snap === undefined ||
    snap.commitment !== signals[SIG.commitment] ||
    snap.milestoneRef !== ref
  ) {
    throw new Error('proof: the proof is not about a committed snapshot of this site');
  }
  // Two hops: the plan was made with a sub-supplier's date, so the proof of that date goes along. It comes from this site's
  // own record of what it verified, never from the browser.
  let upstream: UpstreamProof | undefined;
  if (snap.upstream !== undefined) {
    upstream = (await deps.store.get<StoredProof>(K.proof(snap.upstream.proofId)))?.forward;
    if (upstream === undefined) throw new Error('proof: not sent, the sub-supplier date this plan used is no longer held');
  }
  const head = await currentHead(deps);
  const sent = await deps.store.get<Head>(K.sentHead(partner.id));
  const wire: WireBoundProof = {
    id: ulid(deps.now(), deps.rand(10)),
    circuitId: b.circuitId,
    head,
    snapshotLeaf: await inclusionFor(deps, seq, head.size),
    leaf,
    commitment: signals[SIG.commitment] as string,
    boundDays: Number(signals[SIG.boundDays]),
    proof: b.proof,
    publicSignals: signals,
    ...(sent !== undefined && sent.size < head.size
      ? { consistency: await consistencyFor(deps, sent.size, head.size) }
      : {}),
    ...(upstream === undefined ? {} : { upstream }),
  };
  const own = await checkContents(deps, wire, ref, asked.at);
  if (!own.ok) throw new Error(`proof: not sent, it does not verify here (${own.reason})`);

  const scope = `ticket:${asked.issueKey}`;
  const accounts = await loadAccounts(deps, partner.id, scope);
  let recorded;
  try {
    recorded = charge(accounts, proofCostBits(wire), wire.id, new Date(deps.now()).toISOString(), 'bound');
  } catch (e) {
    if (e instanceof ProbeError) throw new Error(`proof: not sent, ${e.detail}`, { cause: e });
    throw e;
  }
  await saveRecorded(deps, partner.id, scope, recorded);
  await recordCrossing(deps, partner.id, {
    kind: 'proof',
    ref: wire.id,
    costBits: proofCostBits(wire),
    ...(upstream === undefined ? {} : { upstream: { days: upstream.proof.boundDays, org: upstream.proof.head.org } }),
  });
  await deps.store.set(K.sentHead(partner.id), head);
  // What the daily check compares the plan with (triggers/bound-check). A new proof settles any "refresh due" mark.
  await saveBoundRequestIn(deps, partner.id, ref, {
    v: 1,
    issueKey: asked.issueKey,
    at: asked.at,
    sent: { snapshotId: snap.id, milestone: snap.issueKey, days: wire.boundDays, at: deps.now() },
  });
  await enqueueAndFlush(deps, partner.id, { type: 'proof', scope, proof: wire });
  return { ok: true };
}
