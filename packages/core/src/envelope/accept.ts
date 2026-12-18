// Protected logic P-11 (constraints §3): the order in which an inbound envelope is checked, per D-39.
// Pure: signature, MAC and idempotency lookups are injected, so the order is testable without a platform.
import type { Envelope, OrgId, Partner } from '../types/partner';
import { isReject, parseEnvelope } from './codec';
import type { ParseRejectReason } from './codec';

export type AcceptRejectReason =
  | ParseRejectReason // 'too-large' | 'malformed'
  | 'wrong-recipient'
  | 'unknown-sender'
  | 'sender-not-active'
  | 'bad-pairing-mac'
  | 'bad-signature'
  | 'stale-seq'
  | 'duplicate'; // already processed: the caller answers 2xx and does not run the handler again (D-33)

export type AcceptResult = { ok: true; env: Envelope } | { ok: false; reason: AcceptRejectReason };

export interface AcceptContext {
  /** MAX_ENVELOPE_BYTES (config §6). Passed in so tests can vary it. */
  maxBytes: number;
  /** This site's own org id. An envelope addressed to anyone else is refused, so a replay elsewhere fails. */
  self: OrgId;
  partnerOf(id: OrgId): Partner | undefined;
  /** Ed25519 over `encodeEnvelopeForSigning(env)` with the partner's key. Must return false, not throw, on a bad signature. */
  verifySig(env: Envelope): boolean;
  /** True if an envelope with this id was already processed (kept for IDEMPOTENCY_TTL_MS). */
  seen(id: string): boolean;
  /**
   * D-36: true only if the body is an unsealed `pair` or `pair-ack` carrying a valid HMAC under the one-time
   * pairing code. Absent means no pairing is in progress, so a pending partner is refused.
   */
  pairingMacOk?(env: Envelope): boolean;
}

const no = (reason: AcceptRejectReason): AcceptResult => ({ ok: false, reason });

// >>> PROTECTED P-11: envelope acceptance order. See docs/constraints.md §3. Do not edit without owner approval.
/**
 * Order (D-39): raw size, decode, sender known and in an allowed state, signature, sequence, idempotency.
 * Nothing after a failed step runs, so an unauthenticated caller learns nothing about sequence or id state.
 * `rawBytesLength` is the byte length the transport measured before it made the string.
 */
export function acceptEnvelope(rawBytesLength: number, raw: string, ctx: AcceptContext): AcceptResult {
  // Fails closed: a length that is not a non-negative integer within the cap is treated as too large.
  if (!Number.isSafeInteger(rawBytesLength) || rawBytesLength < 0 || rawBytesLength > ctx.maxBytes) {
    return no('too-large');
  }
  const parsed = parseEnvelope(raw, ctx.maxBytes);
  if (isReject(parsed)) return no(parsed.reason);
  const env = parsed;

  if (env.to !== ctx.self) return no('wrong-recipient');

  const partner = ctx.partnerOf(env.from);
  if (partner === undefined) return no('unknown-sender');
  if (partner.state !== 'active') {
    // Only a pending partner's pairing message may pass, and only with a valid MAC (D-36).
    if (partner.state !== 'pending' || env.type !== 'control') return no('sender-not-active');
    if (ctx.pairingMacOk?.(env) !== true) return no('bad-pairing-mac');
  }

  if (!ctx.verifySig(env)) return no('bad-signature');

  // A retry of something already processed has seq <= lastSeqIn, so idempotency decides which refusal it gets.
  if (env.seq <= partner.lastSeqIn) return no(ctx.seen(env.id) ? 'duplicate' : 'stale-seq');
  if (ctx.seen(env.id)) return no('duplicate');

  return { ok: true, env };
}
// <<< PROTECTED P-11

/**
 * D-33: the sequence number for the next new envelope to a partner. Counters start at 0, so the first is 1.
 * The sender must not create another envelope until the previous one got a 2xx; a retry reuses the same
 * envelope (same id, same seq), it does not call this again.
 */
export function nextOutbound(partner: Pick<Partner, 'lastSeqOut'>): number {
  const next = partner.lastSeqOut + 1;
  if (!Number.isSafeInteger(partner.lastSeqOut) || partner.lastSeqOut < 0 || !Number.isSafeInteger(next)) {
    throw new RangeError('nextOutbound: lastSeqOut must be a non-negative safe integer below the maximum');
  }
  return next;
}
