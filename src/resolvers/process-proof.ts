// `log.processProof` (P2, docs/plans/p2-process-absence-proofs.md): the data owner opens a range of this site's own log and
// gets back a file to hand to someone. Read-only: it signs no new leaf and changes no stored value (P-9). It does not send
// anything to a partner and writes no ledger entry or Inspector row, because nothing crosses between companies through Veil
// (the owner hands over the file). The log files `log.ts` (P-9, P-10) are called, never edited.
import { buildProcessProof, type Leaf, type ResolverRequest, type ResolverResponse } from '@veil/core';
import { hashNode } from '@veil/crypto';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K } from '../state/keys';
import { requireAdmin } from './gate';
import { currentHead, headAt, leafHashOf } from './log';

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** The first `size` leaves, in position order. Reads only. A gap or a short log is an error: a proof must not be built on it. */
async function leavesUpTo(deps: Deps, size: number): Promise<Leaf[]> {
  const rows = await deps.store.list<{ leaf: Leaf }>(K.leafPrefix);
  const leaves = rows.map((r) => r.value.leaf).sort((a, b) => a.seq - b.seq).slice(0, size);
  if (leaves.length !== size || leaves.some((l, i) => l.seq !== i)) throw new Error('log: the leaves are not contiguous');
  return leaves;
}

/**
 * `size` picks which of this site's signed heads to prove against (the one a verifier pinned); without it, the newest. A
 * rule that is false for the range gets no file: the reply names the first event that breaks it, to the owner, on the owner's
 * own screen. Logs counts and sizes only: never a subject, a source id, a salt or a fingerprint.
 */
export async function logProcessProof(
  deps: Deps,
  req: ResolverRequest<'log.processProof'>,
): Promise<ResolverResponse<'log.processProof'>> {
  await requireAdmin(deps); // the file holds every event of the range in full, salts included: administrators only, as for the other site-wide screens
  if (req.size !== undefined && !isCount(req.size)) return { ok: false, reason: 'bad-range' };
  const head = req.size === undefined ? await currentHead(deps) : await headAt(deps, req.size);
  if (head === undefined) return { ok: false, reason: 'bad-range' };
  const built = buildProcessProof(
    { head, leaves: await leavesUpTo(deps, head.size), from: req.from, to: req.to, rule: req.rule },
    { leafHash: leafHashOf, hashNode },
  );
  if (!built.ok) {
    deps.log('process.refused', { reason: built.reason });
    return built.seq === undefined ? { ok: false, reason: built.reason } : { ok: false, reason: built.reason, seq: built.seq };
  }
  deps.log('process.proof', { events: built.proof.leaves.length, size: head.size });
  return { ok: true, file: { v: 1, signKey: (await siteIdentity(deps)).signKeyHex, proof: built.proof } };
}
