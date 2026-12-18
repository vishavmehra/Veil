// Single-event disclosure, backend half (P1, roadmap §2.2 item 2, flow §8, D-65). Over the witness log: the supplier
// assembles one leaf with its salt and inclusion path against a head it has signed; the customer checks such a leaf against
// the head it has pinned for that supplier. Reads only, apart from the one crossing row the receiving side writes. The
// log files (`resolvers/log.ts`, P-9 and P-10) are only called here.
//   `log.events` and `log.export` (administrator): pick one event; the file an auditor checks. Nothing crosses.
//   `log.disclose` (administrator): send one event to a paired partner. A crossing: charged, in the Inspector.
//   `handleDisclosure` (inbound): a leaf from a partner is checked against the pin and shown in the Inspector.
import {
  COST_DISCLOSURE_BITS,
  INSPECTOR_PAGE_SIZE,
  ProbeError,
  charge,
  checkLeafDisclosure,
  eventOf,
  type DisclosureCheck,
  type Head,
  type InclusionProof,
  type Leaf,
  type LeafDisclosure,
  type LogEvent,
  type OrgId,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import { hashNode } from '@veil/crypto';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K, isOrg, isScope } from '../state/keys';
import { loadAccounts, saveRecorded } from '../state/ledger';
import { activePartner, getFlag, getPartner } from '../state/partners';
import { recordCrossing } from '../state/records';
import { enqueue, enqueueAndFlush } from '../transport/outbox';
import { requireAdmin } from './gate';
import { consistencyFor, currentHead, headAt, inclusionFor, leafAt, leafHashOf, syncFrontier } from './log';

/**
 * The leaf at `seq`, its inclusion path and the head it is proven against. `size` picks which of this site's signed heads
 * to prove against (the one the receiver has pinned); without it, the newest. The leaf must be inside that head.
 */
export async function buildLeafDisclosure(deps: Deps, seq: number, size?: number): Promise<LeafDisclosure> {
  const head = size === undefined ? await currentHead(deps) : await headAt(deps, size);
  if (head === undefined) throw new Error('disclosure: no head of that size was signed');
  if (!Number.isSafeInteger(seq) || seq < 0 || seq >= head.size) throw new Error('disclosure: no such event in that head');
  const leaf = await leafAt(deps, seq);
  if (leaf === undefined) throw new Error('disclosure: no such event');
  return { v: 1, head, leaf, inclusion: await inclusionFor(deps, seq, head.size) };
}

export type PinnedCheck = DisclosureCheck | { ok: false; reason: 'unknown-partner' | 'flagged' | 'no-pin' };

/**
 * Customer side: is `leaf` the event at `inclusion.seq` of the log whose head this site pinned for `from`? The pin is the
 * only head trusted: it was signature-checked and consistency-checked when it was set (P-10). A flagged partner is refused
 * like everywhere else (flow §3.2). A leaf newer than the pin cannot be shown until a newer head has been pinned.
 */
export async function checkDisclosureAgainstPin(
  deps: Deps,
  from: OrgId,
  received: { leaf: Leaf; inclusion: InclusionProof },
): Promise<PinnedCheck> {
  const partner = await getPartner(deps, from);
  if (partner === undefined) return { ok: false, reason: 'unknown-partner' };
  if ((await getFlag(deps, from)) !== undefined) return { ok: false, reason: 'flagged' };
  const pin = partner.pinnedHead;
  if (pin === undefined) return { ok: false, reason: 'no-pin' };
  // Whatever head a sender names, only the pinned one is checked against.
  return checkLeafDisclosure(
    { v: 1, head: pin, leaf: received.leaf, inclusion: received.inclusion },
    { leafHash: leafHashOf, hashNode, headTrusted: (h) => h === pin },
  );
}

/**
 * `log.events`: the log newest first, a page at a time, five fields of each event. The salt, the digest and the hashed
 * actor stay here until an event is disclosed. Administrator only: the subjects are issue ids this person may not browse.
 * ponytail: one read per event of the page; a prefix range read when pages must skip far.
 */
export async function logEvents(
  deps: Deps,
  req: ResolverRequest<'log.events'>,
): Promise<ResolverResponse<'log.events'>> {
  await requireAdmin(deps);
  if (req.before !== null && (!Number.isSafeInteger(req.before) || req.before < 0)) throw new Error('log: bad position');
  const { frontier } = await syncFrontier(deps);
  const top = Math.min(req.before ?? frontier.size, frontier.size);
  const low = Math.max(0, top - INSPECTOR_PAGE_SIZE);
  const items: LogEvent[] = [];
  for (let seq = top - 1; seq >= low; seq--) {
    const leaf = await leafAt(deps, seq);
    if (leaf === undefined) throw new Error('log: the leaves are not contiguous');
    items.push(eventOf(leaf));
  }
  return { size: frontier.size, items, next: low > 0 ? low : null };
}

/** `log.export`: one event against the newest head, with the key that head is signed with: the file an auditor checks. */
export async function logExport(
  deps: Deps,
  req: ResolverRequest<'log.export'>,
): Promise<ResolverResponse<'log.export'>> {
  await requireAdmin(deps);
  return { disclosure: await buildLeafDisclosure(deps, req.seq), signKey: (await siteIdentity(deps)).signKeyHex };
}

/**
 * `log.disclose`: send one event to a paired partner. What crosses is that leaf (with its salt) and its inclusion path,
 * proved against a head the partner already pins: the last head this site sent it if the event is in it, else a newer head
 * goes first, with its consistency proof, so the partner's pin moves forward under the usual rule (P-10) before the event
 * is checked. The charge is flat (`COST_DISCLOSURE_BITS`), written before anything leaves (P-14), and depends on no
 * content (I-2). Administrator only: this releases an event the sender may not otherwise browse.
 */
export async function logDisclose(
  deps: Deps,
  req: ResolverRequest<'log.disclose'>,
): Promise<ResolverResponse<'log.disclose'>> {
  await requireAdmin(deps);
  if (!isOrg(req.partner) || !isScope(req.scope) || req.scope === 'relationship') {
    throw new Error('disclosure: bad partner or scope');
  }
  const partner = await activePartner(deps, req.partner);
  const sent = await deps.store.get<Head>(K.sentHead(partner.id));
  // The pin the partner holds, as far as this site knows: the head it was last sent. Only a head it has not seen needs
  // sending, and only when the event is newer than the one it holds.
  const held = sent !== undefined && Number.isSafeInteger(req.seq) && req.seq >= 0 && req.seq < sent.size;
  const disclosure = await buildLeafDisclosure(deps, req.seq, held ? sent.size : undefined);
  const newer = held ? undefined : disclosure.head;

  const accounts = await loadAccounts(deps, partner.id, req.scope);
  let recorded;
  try {
    recorded = charge(accounts, COST_DISCLOSURE_BITS, String(req.seq), new Date(deps.now()).toISOString(), 'disclosure');
  } catch (e) {
    if (e instanceof ProbeError) throw new Error(`disclosure: not sent, ${e.detail}`, { cause: e });
    throw e;
  }
  await saveRecorded(deps, partner.id, req.scope, recorded);
  if (newer !== undefined) {
    await recordCrossing(deps, partner.id, { kind: 'head', ref: String(newer.size), costBits: 0 });
    await deps.store.set(K.sentHead(partner.id), newer);
    await enqueue(deps, partner.id, {
      type: 'head',
      head: newer,
      ...(sent !== undefined ? { consistency: await consistencyFor(deps, sent.size, newer.size) } : {}),
    });
  }
  await recordCrossing(deps, partner.id, {
    kind: 'disclosure',
    ref: String(req.seq),
    costBits: COST_DISCLOSURE_BITS,
    disclosed: eventOf(disclosure.leaf),
  });
  await enqueueAndFlush(deps, partner.id, { type: 'disclosure', leaf: disclosure.leaf, inclusion: disclosure.inclusion });
  return { ok: true };
}

/**
 * Customer side, on receipt of a `disclosure` envelope from `from` (after envelope acceptance). The check is against the
 * pinned head; the result, good or bad, is a row in the Inspector (I-3) holding the event as the partner showed it, so
 * a reader can see what was claimed and whether it held. Never throws on content; the envelope is not retried.
 */
export async function handleDisclosure(
  deps: Deps,
  from: OrgId,
  received: { leaf: Leaf; inclusion: InclusionProof },
): Promise<boolean> {
  const res = await checkDisclosureAgainstPin(deps, from, received);
  await recordCrossing(deps, from, {
    kind: 'disclosure',
    ref: String(received.leaf.seq),
    costBits: COST_DISCLOSURE_BITS,
    disclosed: { ...eventOf(received.leaf), verified: res.ok, ...(res.ok ? {} : { reason: res.reason }) },
  });
  deps.log('disclosure.received', { partner: from, seq: received.leaf.seq, ok: res.ok }); // ids and a verdict, never a field
  return true;
}
