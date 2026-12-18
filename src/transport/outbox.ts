// Outbox: signed, sealed envelopes to one partner, sent stop-and-wait (D-33). The sender sends the next envelope only
// after the previous one got a 2xx; on failure it retries the same envelope (same id, same seq) with backoff, and
// the receiver is idempotent on `id`. Bodies are never logged (constraints §5).
import {
  IDEMPOTENCY_TTL_MS,
  MAX_ENVELOPE_BYTES,
  OUTBOX_RETRY_MS,
  encodeEnvelope,
  encodeEnvelopeForSigning,
  nextOutbound,
  ulid,
  type Body,
  type Envelope,
  type OrgId,
} from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K } from '../state/keys';
import { getPartner, putPartner } from '../state/partners';
import { loadOutProbe, recordCrossing, saveOutProbe } from '../state/records';
import { encodeBody, isPairingOp } from './body';
import { OUTBOX_EXPIRY_MS, ulidTimeMs } from './lifetime';

interface Queued {
  v: 1;
  env: Envelope;
  attempts: number;
  /** Earliest time of the next try, epoch ms. */
  nextAt: number;
  delivered: boolean;
  /** Set when the retry window passed with no 2xx: the envelope is never sent again and the queue moves on. */
  failed?: boolean;
  /** The id the Inspector row of this message carries (probe id, proof id, ...); null for pairing messages, which have none. */
  ref?: string | null;
}

/** More than this many envelopes in one flush means something is wrong; the rest wait for the next trigger. */
const MAX_PER_FLUSH = 8;
const SLOT_TRIES = 5;

const backoff = (attempts: number): number =>
  Math.min(
    OUTBOX_RETRY_MS.max,
    OUTBOX_RETRY_MS.initial * OUTBOX_RETRY_MS.factor ** Math.max(0, attempts - 1),
  );

/** The id under which the Inspector shows this message, so a failure to deliver it can be shown against the same id. */
function refOf(body: Body, envId: string): string | null {
  switch (body.type) {
    case 'probe':
      return body.probe.id;
    case 'answer':
      return body.answer.probeId;
    case 'head':
      return String(body.head.size);
    case 'proof':
      return 'id' in body.proof ? body.proof.id : body.scope; // a closure notice is shown against its ticket
    case 'disclosure':
      return String(body.leaf.seq); // the Inspector row of a disclosure names the event by its position (D-65)
    case 'control': {
      if (isPairingOp(body.op)) return null; // pairing leaves no Inspector row, so nothing to correct
      const data = body.data as Record<string, unknown>;
      // A confirm carries our head; its Inspector row is the head crossing, whose reference is the head size (SEC-09).
      const size = body.op === 'confirm' ? (data['head'] as { size?: unknown } | undefined)?.size : undefined;
      if (typeof size === 'number') return String(size);
      const id = data['probeId'] ?? data['milestoneRef'];
      return typeof id === 'string' ? id : envId;
    }
  }
}

/**
 * Builds, signs and stores the next envelope to `partnerId`. The outbox key is the claim on the sequence number, so
 * two concurrent callers get different numbers. Nothing is sent here: `flush` does that.
 */
export async function enqueue(deps: Deps, partnerId: OrgId, body: Body): Promise<Envelope> {
  const partner = await getPartner(deps, partnerId);
  if (partner === undefined) throw new Error('outbox: unknown partner');
  const pairing = body.type === 'control' && isPairingOp(body.op);
  if (!pairing && partner.state !== 'active') throw new Error('outbox: the connection is not active');

  const me = await siteIdentity(deps);
  const bodyText = encodeBody(deps, body, partner.sealKey);
  let seq = nextOutbound(partner);
  for (let tries = 0; tries < SLOT_TRIES; tries++, seq++) {
    const unsigned = {
      v: 1 as const,
      id: ulid(deps.now(), deps.rand(10)),
      from: me.org,
      to: partnerId,
      seq,
      type: body.type,
      body: bodyText,
    };
    const env: Envelope = {
      ...unsigned,
      sig: hex(sign(utf8(encodeEnvelopeForSigning(unsigned)), me.sign.secretKey)),
    };
    if (new TextEncoder().encode(encodeEnvelope(env)).length > MAX_ENVELOPE_BYTES) {
      throw new Error('outbox: the envelope is larger than the receiver accepts');
    }
    const queued: Queued = { v: 1, env, attempts: 0, nextAt: 0, delivered: false, ref: refOf(body, env.id) };
    if (await deps.store.createIfAbsent(K.outbox(partnerId, seq), queued)) {
      const fresh = (await getPartner(deps, partnerId)) ?? partner;
      if (fresh.lastSeqOut < seq) await putPartner(deps, { ...fresh, lastSeqOut: seq });
      return env;
    }
  }
  throw new Error('outbox: could not claim a sequence number');
}

export interface FlushResult {
  sent: number;
  /** Envelopes still waiting (including one that failed just now). */
  pending: number;
}

/**
 * The retry window for this envelope has passed: stop sending it, show that it did not arrive (I-3: the Inspector row
 * made when it was queued said it left), and let the queue move on (D-33). The queue entry stays as a marker, like a
 * delivered one, so its sequence slot cannot be claimed again.
 */
async function giveUp(deps: Deps, partnerId: OrgId, row: { key: string; value: Queued }): Promise<void> {
  const { env, ref } = row.value;
  if (ref !== undefined && ref !== null) {
    // The crossing first: a crash between the two writes then shows the failure twice, never zero times.
    await recordCrossing(deps, partnerId, { kind: 'undelivered', ref, costBits: 0 });
    if (env.type === 'probe') {
      const out = await loadOutProbe(deps, ref);
      if (out?.status === 'sent') await saveOutProbe(deps, { ...out, status: 'expired' });
    }
  }
  await deps.store.set(row.key, { ...row.value, failed: true }, { ttlSeconds: Math.floor(IDEMPOTENCY_TTL_MS / 1000) });
  deps.log('outbox.expired', { partner: partnerId, seq: env.seq, type: env.type });
}

/**
 * Sends waiting envelopes in order, stopping at the first one the partner does not accept with a 2xx.
 * `force` ignores the backoff clock: a message that just arrived from the partner shows it is reachable.
 */
export async function flush(
  deps: Deps,
  partnerId: OrgId,
  opts: { force?: boolean } = {},
): Promise<FlushResult> {
  const partner = await getPartner(deps, partnerId);
  if (partner === undefined) throw new Error('outbox: unknown partner');
  let sent = 0;
  for (let i = 0; i < MAX_PER_FLUSH; i++) {
    const rows = (await deps.store.list<Queued>(K.outboxPrefix(partnerId))).sort((a, b) =>
      a.key < b.key ? -1 : 1,
    );
    const waiting = rows.filter((r) => !r.value.delivered && r.value.failed !== true);
    const head = waiting[0];
    if (head === undefined) return { sent, pending: 0 };
    // The envelope id is a ULID made when it was queued, so it carries the age of the message.
    const queuedAt = ulidTimeMs(head.value.env.id);
    if (queuedAt !== undefined && deps.now() - queuedAt >= OUTBOX_EXPIRY_MS) {
      await giveUp(deps, partnerId, head);
      continue;
    }
    if (opts.force !== true && head.value.nextAt > deps.now()) return { sent, pending: waiting.length };

    let ok: boolean;
    try {
      // VERIFY IN FORGE (U-03): a POST to the partner's web trigger URL is allowed by the egress declaration and the
      // partner answers 2xx for an accepted or duplicate envelope. If blocked: relay F3 (technical-doc §7.5).
      const res = await deps.platform.http.post(partner.inboundUrl, encodeEnvelope(head.value.env));
      ok = res.status >= 200 && res.status < 300;
    } catch {
      ok = false; // unreachable partner: same as a refusal, retry later
    }
    if (ok) {
      // Keep a tiny marker (not a delete) so the slot cannot be reused before the sequence counter has caught up.
      const marker: Queued = { ...head.value, delivered: true };
      await deps.store.set(head.key, marker, { ttlSeconds: Math.floor(IDEMPOTENCY_TTL_MS / 1000) });
      sent++;
      continue;
    }
    const attempts = head.value.attempts + 1;
    await deps.store.set(head.key, { ...head.value, attempts, nextAt: deps.now() + backoff(attempts) });
    deps.log('outbox.retry', { partner: partnerId, seq: head.value.env.seq, attempts });
    return { sent, pending: waiting.length };
  }
  return { sent, pending: 1 };
}

/** Enqueue and try once: what resolvers call after they have recorded the crossing (flow §7.3: save, then send). */
export async function enqueueAndFlush(deps: Deps, partnerId: OrgId, body: Body): Promise<Envelope> {
  const env = await enqueue(deps, partnerId, body);
  try {
    await flush(deps, partnerId);
  } catch {
    // The envelope is safely stored; the heartbeat or the next call retries it.
  }
  return env;
}
