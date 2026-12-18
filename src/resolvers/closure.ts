// Closing a ticket's exchange and exporting its transcript signed (design-doc §14.2 and §15, technical-doc §3.5).
//   Data owner, `inspector.close`: the chain is checked, one `transcript.closed` leaf is appended to this site's witness log
//     (once per ending), and the asker is told with the leaf, its inclusion path and a signed head.
//   Asker, `receiveClosure`: the notice is checked against the head this site has pinned for the owner (P-10), and this site's
//     own witness log gets a leaf for the same ending. Neither site's log can then show another ending without the two disagreeing.
//   Data owner, `inspector.exportSigned`: the chain, signed with this site's key, with the closing record when it matches.
// The log files (`resolvers/log.ts`, P-9 and P-10) are only called here. The notice rides in a `proof` envelope, whose handler
// forwards it here, because the inbound switch (P-11) is not edited by this task: see the notes of task transcript-export.
import {
  buildSignedTranscript,
  chainEnd,
  closedDigestText,
  parseClosureNotice,
  ulid,
  verifyChain,
  type ClosedFacts,
  type ClosureNotice,
  type ClosureNoticeRejection,
  type Head,
  type Leaf,
  type OrgId,
  type ResolverRequest,
  type ResolverResponse,
  type TranscriptClosure,
} from '@veil/core';
import { hex, sha256Hex, sign, utf8 } from '@veil/crypto';
import { isoOf, type CallContext, type Deps } from '../deps';
import { anchorHead, stampedHeadIncluding } from '../state/anchor';
import { fingerprintOf, siteIdentity } from '../state/identity';
import { K, isOrg, isScope } from '../state/keys';
import { activePartner, getFlag, getPartner } from '../state/partners';
import { loadTicketPartner, loadTranscript, outProbesOfScope, recordCrossing } from '../state/records';
import { enqueueAndFlush } from '../transport/outbox';
import { checkDisclosureAgainstPin } from './disclosure';
import {
  acceptPartnerHead,
  actorHashOf,
  appendToLog,
  consistencyFor,
  currentHead,
  digestOf,
  inclusionFor,
} from './log';

const isTicketScope = (s: unknown): s is string => isScope(s) && s !== 'relationship';

/** The leaf digest for these facts: what both sites write and what a checker recomputes. */
export const closedDigestOf = (facts: ClosedFacts): string => digestOf(closedDigestText(facts));

/**
 * The newest `transcript.closed` leaf of this site's log for `scope` with this digest, or undefined. Reads the leaves the way
 * `inclusionFor` does (one list); a log of thousands of leaves makes this slow.
 * ponytail: a closing index key when a log is long enough for the scan to matter.
 */
export async function findClosureLeaf(deps: Deps, scope: string, digest: string): Promise<Leaf | undefined> {
  const rows = await deps.store.list<{ leaf: Leaf }>(K.leafPrefix);
  return rows
    .map((r) => r.value.leaf)
    .filter((l) => l.type === 'transcript.closed' && l.subject === scope && l.digest === digest)
    .sort((a, b) => b.seq - a.seq)[0];
}

/** Request checks shared by the two owner-side resolvers: a real ticket scope and a known partner. */
async function ownerRequest(deps: Deps, req: { partner: OrgId; scope: string }) {
  if (!isOrg(req.partner) || !isTicketScope(req.scope)) throw new Error('inspector: bad partner or scope');
  const bound = await loadTicketPartner(deps, req.scope);
  if (bound !== undefined && bound !== req.partner) throw new Error('inspector: this ticket answers another partner');
  const entries = await loadTranscript(deps, req.scope);
  const check = verifyChain(entries, sha256Hex);
  if (!check.ok) throw new Error(`inspector: the transcript does not verify at entry ${check.at}`);
  return { entries, me: await siteIdentity(deps) };
}

/** `inspector.exportSigned`: the transcript chain of a ticket, signed by this site, with the closing record when there is one. */
export async function inspectorExportSigned(
  deps: Deps,
  req: ResolverRequest<'inspector.exportSigned'>,
): Promise<ResolverResponse<'inspector.exportSigned'>> {
  const { entries, me } = await ownerRequest(deps, req);
  const partner = await getPartner(deps, req.partner);
  if (partner === undefined) throw new Error('inspector: unknown partner');
  const leaf = await findClosureLeaf(deps, req.scope, closedDigestOf({ owner: me.org, scope: req.scope, ...chainEnd(entries) }));
  let closed: TranscriptClosure | undefined;
  if (leaf !== undefined) {
    // The earliest head that includes the closing leaf and has a public timestamp, so the file can show when it existed by;
    // the current head when none is stamped yet (a later export, after the next beat, carries one).
    const stamped = await stampedHeadIncluding(deps, me.org, leaf.seq);
    const head = stamped?.head ?? (await currentHead(deps));
    closed = {
      leaf,
      inclusion: await inclusionFor(deps, leaf.seq, head.size),
      head,
      ...(stamped === undefined ? {} : { anchor: stamped.record, anchorReceipt: stamped.receipt }),
    };
  }
  return buildSignedTranscript(
    {
      owner: { org: me.org, signKey: me.signKeyHex, fingerprint: me.fingerprint },
      partner: { org: partner.id, fingerprint: fingerprintOf(partner.signKey, partner.sealKey) },
      scope: req.scope,
      entries,
      at: isoOf(deps.now()),
      closed,
    },
    (text) => hex(sign(utf8(text), me.sign.secretKey)),
  );
}

/** `inspector.close`: record where the chain ends, in this site's log, and tell the asker. */
export async function inspectorClose(
  deps: Deps,
  req: ResolverRequest<'inspector.close'>,
  ctx: CallContext,
): Promise<ResolverResponse<'inspector.close'>> {
  const { entries, me } = await ownerRequest(deps, req);
  const end = chainEnd(entries);
  if (end.count === 0) throw new Error('inspector: nothing to close, no question has been decided for this ticket');
  // Before anything is written: a leaf this site cannot tell its partner about would be a closing nobody else records.
  const partner = await activePartner(deps, req.partner);

  const digest = closedDigestOf({ owner: me.org, scope: req.scope, ...end });
  const leaf =
    (await findClosureLeaf(deps, req.scope, digest)) ??
    (await appendToLog(deps, {
      type: 'transcript.closed',
      subject: req.scope,
      actorHash: actorHashOf(me.salt, ctx.accountId ?? 'unknown'),
      sourceAt: deps.now(),
      sourceId: `close:${req.scope}:${end.count}:${end.finalHash.slice(0, 16)}`,
      digest,
    }));

  // Every close tells the asker again: the notice is idempotent there, and a first one that was never queued is not lost.
  const head = await currentHead(deps);
  const sent = await deps.store.get<Head>(K.sentHead(partner.id));
  const notice: ClosureNotice = {
    kind: 'transcript.closed',
    v: 1,
    scope: req.scope,
    count: end.count,
    finalHash: end.finalHash,
    leaf,
    inclusion: await inclusionFor(deps, leaf.seq, head.size),
    head,
    ...(sent !== undefined && sent.size < head.size ? { consistency: await consistencyFor(deps, sent.size, head.size) } : {}),
  };
  await deps.store.set(K.sentHead(partner.id), head);
  await recordCrossing(deps, partner.id, { kind: 'closed', ref: req.scope, costBits: 0 });
  await enqueueAndFlush(deps, partner.id, { type: 'proof', scope: req.scope, proof: notice });
  // Public anchoring: the head that now holds the closing record gets its timestamp at once, so the export that follows carries it.
  // Best effort, last, and it never changes the outcome of the close (`anchorHead` does not throw).
  await anchorHead(deps, head);
  return { ok: true, count: end.count, finalHash: end.finalHash };
}

/**
 * A closing notice this site refused (owner decision 2026-12-18, after item 83 did the same for a verified date): a log line, and
 * a row in this site's own Inspector, kind `closure-rejected`, local, with the reason from the closed list. The row is this
 * site's record only: the caller returns false, which the inbound handler answers like any other accepted envelope, so the
 * sender learns nothing (SEC-08). Nothing is charged and no ledger entry is written: the receiver of a notice never is.
 * `scope` is the ticket the notice names, shown only when it passed the same format check as any ticket scope (a notice has no
 * id of its own, and the accepted notice's row uses the scope as its reference too); otherwise a local id, never text from the body.
 */
async function reject(deps: Deps, from: OrgId, scope: string | undefined, rejected: ClosureNoticeRejection): Promise<false> {
  deps.log('closure.rejected', { partner: from, reason: rejected });
  await recordCrossing(deps, from, {
    kind: 'closure-rejected',
    ref: isTicketScope(scope) ? scope : ulid(deps.now(), deps.rand(10)),
    costBits: 0,
    rejectedClosure: rejected,
  });
  return false;
}

/**
 * Asker side: the data owner `from` closed the exchange of a ticket this site asked questions on. Checks, in order: the notice
 * is well formed; this site did ask `from` questions on that ticket; the head is one this site accepts as the owner's (signature,
 * and it extends the pin, P-10); the leaf is in that head; the leaf is a closing leaf for this ticket and these facts. Only then
 * does this site's own log get a leaf, once per ending. Returns false for a notice it did not act on, and then this site's own
 * Inspector lists it (`reject`).
 */
export async function receiveClosure(deps: Deps, from: OrgId, raw: unknown): Promise<boolean> {
  const n = parseClosureNotice(raw);
  const partner = await getPartner(deps, from);
  // No Inspector to list it in, and `acceptEnvelope` has already refused a sender that is not an active partner.
  if (partner === undefined) return false;
  if (n === undefined || !isTicketScope(n.scope)) return reject(deps, from, undefined, 'malformed');
  if (partner.state !== 'active') return reject(deps, from, n.scope, 'partner-not-active');
  if ((await getFlag(deps, from)) !== undefined) return reject(deps, from, n.scope, 'partner-flagged');
  if (!(await outProbesOfScope(deps, n.scope)).some((o) => o.to === from)) return reject(deps, from, n.scope, 'not-an-exchange');

  const pin = await acceptPartnerHead(deps, from, n.head, n.consistency);
  if (!pin.ok) return reject(deps, from, n.scope, `head-${pin.reason}`);
  const shown = await checkDisclosureAgainstPin(deps, from, { leaf: n.leaf, inclusion: n.inclusion });
  if (!shown.ok) return reject(deps, from, n.scope, shown.reason);
  const digest = closedDigestOf({ owner: from, scope: n.scope, count: n.count, finalHash: n.finalHash });
  if (n.leaf.type !== 'transcript.closed' || n.leaf.subject !== n.scope || n.leaf.digest !== digest) {
    return reject(deps, from, n.scope, 'wrong-closing-record');
  }

  if ((await findClosureLeaf(deps, n.scope, digest)) === undefined) {
    const me = await siteIdentity(deps);
    await appendToLog(deps, {
      type: 'transcript.closed',
      subject: n.scope,
      actorHash: actorHashOf(me.salt, 'closure-notice'),
      sourceAt: deps.now(),
      sourceId: `closed:${from}:${n.scope}:${n.count}:${n.finalHash.slice(0, 16)}`,
      digest,
    });
  }
  await recordCrossing(deps, from, { kind: 'closed', ref: n.scope, costBits: 0 }); // each notice that crossed is a row (I-3)
  return true;
}
