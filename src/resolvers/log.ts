// The witness log and head pinning (technical-doc §5.7, §5.8; D-45; constraints P-9 and P-10). Append-only: a leaf is
// written once under its own key with create-if-absent, and nothing here updates or deletes one. The frontier is a
// cache that can always be rebuilt from the leaves, so a crash between the two writes loses nothing (flow §7.3).
import {
  EMPTY_FRONTIER,
  EMPTY_ROOT,
  appendLeaf,
  checkHead,
  headSigningFields,
  canonicalJson,
  packLeaf,
  proveConsistency,
  proveInclusion,
  type ConsistencyProof,
  type Frontier,
  type Head,
  type HeadRejection,
  type InclusionProof,
  type Leaf,
  type OrgId,
  type Partner,
} from '@veil/core';
import { hashLeaf, hashNode, poseidon, randomSaltHex, sha248, unhex, utf8, verify } from '@veil/crypto';
import type { Deps } from '../deps';
import { signHead, siteIdentity } from '../state/identity';
import { K } from '../state/keys';
import { getFlag, getPartner, putPartner, setFlag } from '../state/partners';

interface StoredLeaf {
  v: 1;
  leaf: Leaf;
  /** Leaf hash, decimal. */
  hash: string;
}

interface StoredFrontier {
  v: 1;
  size: number;
  peaks: string[];
  root: string;
}

const MAX_CLAIM_TRIES = 64;

export const leafHashOf = (leaf: Leaf): bigint => hashLeaf(packLeaf(leaf, sha248));

/** A leaf's hashed actor: the account id mixed with this site's salt, so the log never holds an account id (§3.5). */
export function actorHashOf(siteSalt: string, accountId: string): string {
  return poseidon([sha248(accountId), sha248(siteSalt)]).toString();
}

/** A decimal field element from the digest of some text, for `Leaf.digest`. */
export const digestOf = (text: string): string => sha248(text).toString();

const toFrontier = (s: StoredFrontier): Frontier => ({ size: s.size, peaks: s.peaks.map((p) => BigInt(p)) });

/**
 * Brings the stored frontier up to the last contiguous leaf. Leaves are read in order, so the result is the same
 * whichever writer runs this, and a stale write of the frontier only costs a little catch-up work.
 */
export async function syncFrontier(deps: Deps): Promise<{ frontier: Frontier; root: bigint }> {
  const stored = await deps.store.get<StoredFrontier>(K.frontier);
  let frontier = stored === undefined ? EMPTY_FRONTIER : toFrontier(stored);
  let root = stored === undefined ? EMPTY_ROOT : BigInt(stored.root);
  let moved = false;
  for (;;) {
    const next = await deps.store.get<StoredLeaf>(K.leaf(frontier.size));
    if (next === undefined) break;
    ({ frontier, root } = appendLeaf(frontier, BigInt(next.hash), hashNode));
    moved = true;
  }
  if (moved) {
    const out: StoredFrontier = {
      v: 1,
      size: frontier.size,
      peaks: frontier.peaks.map(String),
      root: root.toString(),
    };
    await deps.store.set(K.frontier, out);
  }
  return { frontier, root };
}

export type NewLeaf = Omit<Leaf, 'seq' | 'salt'>;

/** Claims the next sequence number by creating its leaf key (D-45), then folds the leaf into the frontier. */
export async function appendToLog(deps: Deps, fields: NewLeaf): Promise<Leaf> {
  const hint = (await deps.store.get<StoredFrontier>(K.frontier))?.size ?? 0;
  const salt = randomSaltHex(deps.rand);
  for (let seq = hint, tries = 0; tries < MAX_CLAIM_TRIES; seq++, tries++) {
    const leaf: Leaf = { ...fields, seq, salt };
    const stored: StoredLeaf = { v: 1, leaf, hash: leafHashOf(leaf).toString() };
    if (await deps.store.createIfAbsent(K.leaf(seq), stored)) {
      await syncFrontier(deps);
      return leaf;
    }
  }
  throw new Error('log: could not claim a sequence number');
}

async function loadLeaves(deps: Deps, size: number): Promise<StoredLeaf[]> {
  const rows = (await deps.store.list<StoredLeaf>(K.leafPrefix)).map((r) => r.value);
  const leaves = rows.sort((a, b) => a.leaf.seq - b.leaf.seq).slice(0, size);
  if (leaves.length !== size || leaves.some((l, i) => l.leaf.seq !== i))
    throw new Error('log: the leaves are not contiguous');
  return leaves;
}

export async function leafAt(deps: Deps, seq: number): Promise<Leaf | undefined> {
  return (await deps.store.get<StoredLeaf>(K.leaf(seq)))?.leaf;
}

/** The latest signed head. A new one is signed only when the log has grown since the last. */
export async function currentHead(deps: Deps): Promise<Head> {
  const { frontier, root } = await syncFrontier(deps);
  const latest = await deps.store.get<Head>(K.headLatest);
  if (latest !== undefined && latest.size === frontier.size && latest.root === root.toString()) return latest;
  const me = await siteIdentity(deps);
  const head = signHead(me, {
    org: me.org,
    size: frontier.size,
    root: root.toString(),
    at: new Date(deps.now()).toISOString(),
  });
  await deps.store.set(K.head(head.size), head);
  await deps.store.set(K.headLatest, head);
  return head;
}

export const headAt = (deps: Deps, size: number): Promise<Head | undefined> =>
  deps.store.get<Head>(K.head(size));

export async function inclusionFor(deps: Deps, seq: number, size: number): Promise<InclusionProof> {
  const leaves = await loadLeaves(deps, size);
  return proveInclusion(
    leaves.map((l) => BigInt(l.hash)),
    seq,
    size,
    hashNode,
  );
}

export async function consistencyFor(deps: Deps, from: number, to: number): Promise<ConsistencyProof> {
  const leaves = await loadLeaves(deps, to);
  return proveConsistency(
    leaves.map((l) => BigInt(l.hash)),
    from,
    to,
    hashNode,
  );
}

// --- head pinning (P-10) --------------------------------------------------------------------------------------------

/** True if `head.sig` is a valid signature by `signKeyHex` over the head's signed fields. Never throws. */
export function headSigOk(signKeyHex: string, head: Head): boolean {
  try {
    return verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKeyHex));
  } catch {
    return false;
  }
}

export type PinResult =
  | { ok: true; partner: Partner }
  | { ok: false; reason: HeadRejection | 'unknown-partner' | 'flagged' }; // closed, so a proof's rejection row can name it

/**
 * Applies the pinning rule (technical-doc §5.8) to a head from `partner`. On success the new pin is stored. On a
 * rollback, a fork or a bad proof the partner is flagged and the old pin stays. `head.org` must be the partner.
 * A flagged partner's heads are all refused until an administrator reviews the flag (flow §3.2, SEC-10): a fork must
 * not be papered over by a later head that happens to check out.
 */
export async function acceptPartnerHead(
  deps: Deps,
  partnerId: OrgId,
  head: Head,
  consistency: ConsistencyProof | undefined,
): Promise<PinResult> {
  const partner = await getPartner(deps, partnerId);
  if (partner === undefined) return { ok: false, reason: 'unknown-partner' };
  if ((await getFlag(deps, partnerId)) !== undefined) {
    deps.log('head.rejected', { partner: partnerId, reason: 'flagged' });
    return { ok: false, reason: 'flagged' };
  }
  if (head.org !== partner.id) return { ok: false, reason: 'inconsistent' };
  const check = checkHead(
    partner.pinnedHead,
    head,
    consistency,
    (h) => headSigOk(partner.signKey, h),
    hashNode,
  );
  if (!check.ok) {
    // A bad signature or a missing proof is noise or a sender bug, not a fork: only a validly signed head that
    // contradicts the pin (rollback, same size with another root, a proof that does not link) flags the partner.
    if (check.reason !== 'bad-signature' && check.reason !== 'missing-proof')
      await setFlag(deps, partnerId, check.reason);
    deps.log('head.rejected', { partner: partnerId, reason: check.reason });
    return { ok: false, reason: check.reason };
  }
  const next: Partner = { ...partner, pinnedHead: check.pin };
  if (partner.pinnedHead === undefined || partner.pinnedHead.size !== check.pin.size)
    await putPartner(deps, next);
  return { ok: true, partner: next };
}

// --- resolver --------------------------------------------------------------------------------------------------------

export async function logHead(deps: Deps): Promise<Head> {
  return currentHead(deps);
}
