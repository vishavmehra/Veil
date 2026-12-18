// The inbound web trigger: the only door into this site from another company (technical-doc §4.3, P-11, D-39).
// Order, always: measure the raw body, `acceptEnvelope` (size, decode, recipient, sender, state, signature, sequence,
// idempotency), claim the envelope id, and only then open the body and dispatch it by type. Nothing in the body is
// read before the envelope is authenticated, and a body, key or value is never logged (constraints §5).
import {
  IDEMPOTENCY_TTL_MS,
  MAX_ENVELOPE_BYTES,
  acceptEnvelope,
  encodeEnvelopeForSigning,
  type AcceptRejectReason,
  type Body,
  type Envelope,
  type Partner,
} from '@veil/core';
import { unhex, utf8, verify } from '@veil/crypto';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K, isId, isOrg } from '../state/keys';
import { getPartner, putPartner } from '../state/partners';
import { isPairingOp, pairingMac, parseBody, readPlainBody, readSealedBody } from '../transport/body';
import { flush } from '../transport/outbox';
import { receiveCheaperRequest } from '../resolvers/cheaper';
import { decideAndCharge, notifyDecision, receiveAnswer, receiveDecisionNotice } from '../resolvers/gate';
import { handleDisclosure } from '../resolvers/disclosure';
import { acceptPartnerHead } from '../resolvers/log';
import {
  handleConfirm,
  handlePair,
  handlePairAck,
  keysInPairBody,
  pairingCodeFor,
  publicIdentity,
  sameMac,
} from '../resolvers/partner';
import { handleProof } from '../resolvers/proof';
import { handleBoundRequest } from '../resolvers/schedule';

/** The parts of a Forge web trigger request this handler uses (`WebTriggerRequest` in @forge/api). */
export interface InboundRequest {
  method: string;
  body?: string | undefined;
}

/** Shape of a Forge web trigger response (`WebTriggerResponse`). */
export interface InboundResponse {
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
}

const reply = (statusCode: number, payload: unknown): InboundResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(payload),
});

/**
 * Fixed labels only: the answer to a stranger never echoes anything they sent. The four ways of failing to prove who
 * you are share one status and one body (SEC-08), so a caller cannot tell an unknown id from a known one, or learn a
 * partner's state or whether a pairing is pending. The site's own log keeps the exact reason.
 */
const UNAUTHENTICATED = { status: 401, error: 'unauthenticated' } as const;
const STATUS: Record<Exclude<AcceptRejectReason, 'duplicate'>, { status: number; error: string }> = {
  'too-large': { status: 413, error: 'too-large' },
  malformed: { status: 400, error: 'malformed' },
  'wrong-recipient': { status: 404, error: 'wrong-recipient' },
  'unknown-sender': UNAUTHENTICATED,
  'sender-not-active': UNAUTHENTICATED,
  'bad-pairing-mac': UNAUTHENTICATED,
  'bad-signature': UNAUTHENTICATED,
  'stale-seq': { status: 409, error: 'stale-seq' },
};

/** Cheap look at the outer fields, only to know whom to load before the real check. Nothing here is trusted. */
function peek(raw: string): { from: string; id: string } | undefined {
  try {
    const o: unknown = JSON.parse(raw);
    if (typeof o !== 'object' || o === null) return undefined;
    const { from, id } = o as Record<string, unknown>;
    return isOrg(from) && isId(id) ? { from, id } : undefined;
  } catch {
    return undefined;
  }
}

/** A `pair` from a site we do not know yet: its keys come from the body, and must hash to the id it claims. */
async function pendingStub(deps: Deps, raw: string, from: string): Promise<Partner | undefined> {
  try {
    const outer = JSON.parse(raw) as { body?: unknown; type?: unknown };
    if (outer.type !== 'control' || typeof outer.body !== 'string') return undefined;
    const body = parseBody('control', readPlainBody({ body: outer.body }));
    if (body?.type !== 'control' || body.op !== 'pair' || (await pairingCodeFor(deps, from)) === undefined)
      return undefined;
    const keys = keysInPairBody(from, body.data);
    return keys === undefined
      ? undefined
      : { id: from, name: '', ...keys, lastSeqIn: 0, lastSeqOut: 0, state: 'pending' };
  } catch {
    return undefined;
  }
}

export async function handleInbound(deps: Deps, req: InboundRequest): Promise<InboundResponse> {
  // GET: this site's public keys, which a peer needs before it can pair (partner.join). Public data only.
  if (req.method === 'GET') return reply(200, await publicIdentity(deps));
  if (req.method !== 'POST') return reply(405, { error: 'method' });

  const raw = req.body ?? '';
  const rawBytes = new TextEncoder().encode(raw).length;
  if (rawBytes > MAX_ENVELOPE_BYTES) return reply(413, { error: 'too-large' }); // before any parsing or lookup

  const me = await siteIdentity(deps);
  const outer = peek(raw);
  let partner = outer === undefined ? undefined : await getPartner(deps, outer.from);
  if (partner === undefined && outer !== undefined) partner = await pendingStub(deps, raw, outer.from);
  const code =
    outer !== undefined && partner?.state === 'pending' ? await pairingCodeFor(deps, outer.from) : undefined;
  const seen = outer !== undefined && (await deps.store.get(K.seen(outer.id))) !== undefined;

  const accepted = acceptEnvelope(rawBytes, raw, {
    maxBytes: MAX_ENVELOPE_BYTES,
    self: me.org,
    partnerOf: (id) => (partner?.id === id ? partner : undefined),
    verifySig: (env) =>
      partner !== undefined &&
      verify(unhex(env.sig), utf8(encodeEnvelopeForSigning(env)), unhex(partner.signKey)),
    seen: () => seen,
    pairingMacOk: (env) => {
      if (code === undefined || env.type !== 'control') return false;
      const body = parseBody('control', readPlainBody(env));
      if (body?.type !== 'control' || !isPairingOp(body.op) || !('mac' in body)) return false;
      return sameMac(body.mac, pairingMac(code, { type: 'control', op: body.op, data: body.data }));
    },
  });
  if (!accepted.ok) {
    if (accepted.reason === 'duplicate') return reply(200, { ok: true }); // a retry of something already done (D-33)
    deps.log('inbound.rejected', { reason: accepted.reason });
    const { status, error } = STATUS[accepted.reason];
    return reply(status, { error });
  }

  const env = accepted.env;
  // Claim the id before any side effect, so a concurrent retry cannot run the handler twice.
  const ttlSeconds = Math.floor(IDEMPOTENCY_TTL_MS / 1000);
  if (!(await deps.store.createIfAbsent(K.seen(env.id), 1, { ttlSeconds }))) return reply(200, { ok: true });
  try {
    const wasPending = partner?.state === 'pending';
    await dispatch(deps, env, wasPending, me);
    const after = await getPartner(deps, env.from);
    if (after !== undefined && after.lastSeqIn < env.seq)
      await putPartner(deps, { ...after, lastSeqIn: env.seq });
    // The partner just proved it is reachable: send it whatever is waiting, ignoring the retry clock.
    if (after !== undefined) await flush(deps, after.id, { force: true }).catch(() => undefined);
  } catch (e) {
    await deps.store.delete(K.seen(env.id)); // not done: let the sender's retry run it again
    deps.log('inbound.failed', { type: env.type, error: e instanceof Error ? e.name : 'error' });
    return reply(500, { error: 'failed' });
  }
  return reply(200, { ok: true });
}

/** Opens the authenticated envelope and runs the one handler for its type. Content that fails validation is dropped, not retried. */
async function dispatch(
  deps: Deps,
  env: Envelope,
  plain: boolean,
  me: Awaited<ReturnType<typeof siteIdentity>>,
): Promise<void> {
  const decoded = plain ? readPlainBody(env) : readSealedBody(env, me);
  const body: Body | undefined = parseBody(env.type, decoded);
  if (body === undefined) return drop(deps, env, 'bad-body');
  switch (body.type) {
    case 'probe': {
      // The probe's own sender must be the authenticated sender: no one relays another company's question.
      if (body.probe.sender !== env.from || body.scope === 'relationship')
        return drop(deps, env, 'bad-probe');
      // P-14: decide and charge happen here, on receipt, so the decision exists before anyone can ask for the answer.
      const record = await decideAndCharge(deps, body.probe, body.scope);
      if (record.status === 'refused') await notifyDecision(deps, record, 'refused');
      return;
    }
    case 'answer':
      return (await receiveAnswer(deps, env.from, body.scope, body.answer)) === 'ok'
        ? undefined
        : drop(deps, env, 'bad-answer');
    case 'head': {
      const res = await acceptPartnerHead(deps, env.from, body.head, body.consistency);
      return res.ok ? undefined : drop(deps, env, 'bad-head');
    }
    case 'proof':
      return (await handleProof(deps, env.from, body.proof)) ? undefined : drop(deps, env, 'bad-proof');
    case 'disclosure':
      return (await handleDisclosure(deps, env.from, body)) ? undefined : drop(deps, env, 'bad-disclosure');
    case 'control':
      return dispatchControl(deps, env, body);
  }
}

async function dispatchControl(
  deps: Deps,
  env: Envelope,
  body: Extract<Body, { type: 'control' }>,
): Promise<void> {
  const data = body.data as Record<string, unknown>;
  let ok: boolean;
  switch (body.op) {
    case 'pair':
      ok = await handlePair(deps, env.from, env.seq, data);
      break;
    case 'pair-ack':
      ok = await handlePairAck(deps, env.from, data);
      break;
    case 'confirm':
      ok = await handleConfirm(deps, env.from, data);
      break;
    case 'bound-request':
      ok = await handleBoundRequest(deps, env.from, data);
      break;
    case 'policy':
      ok = data['kind'] === 'decision' && (await receiveDecisionNotice(deps, env.from, data));
      break;
    // Least-disclosure request (owner approval 2026-12-18): checked against this site's own question and schema, or dropped.
    case 'cheaper-request':
      ok = await receiveCheaperRequest(deps, env.from, data);
      break;
    case 'rotate':
    case 'ladder':
      ok = false; // not in P0
      break;
  }
  if (!ok) drop(deps, env, `control-${body.op}`);
}

function drop(deps: Deps, env: Envelope, reason: string): void {
  deps.log('inbound.dropped', { type: env.type, reason });
}
