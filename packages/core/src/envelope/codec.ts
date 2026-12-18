// technical-doc §3.7, §4.3, §5.12: envelope wire format and strict parsing.
// Everything here runs on untrusted input, so every field is checked and unknown fields are refused.
import type { Envelope, OrgId } from '../types/partner';
import { canonicalJson } from '../util/canonical-json';
import { isUlid } from '../util/ulid';
import { isEnvelopeType } from './body';

/** Ed25519 signatures are 64 bytes: 128 lowercase hex characters. Protocol constant, not a tunable. */
const SIG_HEX_CHARS = 128;

const ORG_ID_RE = /^[0-9a-f]{32}$/; // technical-doc §3.7: hex of the first 16 bytes of a SHA-256
const SIG_RE = new RegExp(`^[0-9a-f]{${SIG_HEX_CHARS}}$`);
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const FIELDS: ReadonlySet<string> = new Set(['v', 'id', 'from', 'to', 'seq', 'type', 'body', 'sig']);

export type ParseRejectReason = 'too-large' | 'malformed';

/** A refused input. `detail` is a fixed label naming the offending field; it never echoes input text. */
export interface Reject {
  ok: false;
  reason: ParseRejectReason;
  detail: string;
}

export function isReject(x: Envelope | Reject): x is Reject {
  return 'ok' in x && x.ok === false;
}

export function isOrgId(s: string): s is OrgId {
  return ORG_ID_RE.test(s);
}

/** The exact text a sender signs and a receiver verifies: canonical JSON of every field except `sig`. */
export function encodeEnvelopeForSigning(env: Omit<Envelope, 'sig'>): string {
  // Field by field, so a caller handing over a full envelope cannot leak `sig` (or anything else) into the signed text.
  const { v, id, from, to, seq, type, body } = env;
  return canonicalJson({ v, id, from, to, seq, type, body });
}

/** Wire text of a complete envelope. */
export function encodeEnvelope(env: Envelope): string {
  return canonicalJson({
    v: env.v,
    id: env.id,
    from: env.from,
    to: env.to,
    seq: env.seq,
    type: env.type,
    body: env.body,
    sig: env.sig,
  });
}

const malformed = (detail: string): Reject => ({ ok: false, reason: 'malformed', detail });

/**
 * Parses and strictly validates wire text. Rejects, in this order: text over `maxBytes` UTF-8 bytes (before any
 * parsing), invalid JSON, a non-object, unknown fields, then each field in turn.
 */
export function parseEnvelope(raw: string, maxBytes: number): Envelope | Reject {
  // A string never has fewer UTF-8 bytes than UTF-16 units, so the cheap test goes first and bounds the encode below.
  if (raw.length > maxBytes || new TextEncoder().encode(raw).length > maxBytes) {
    return { ok: false, reason: 'too-large', detail: 'raw' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return malformed('json');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return malformed('envelope');
  const o = parsed as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (!FIELDS.has(key)) return malformed('unknown-field');
  }
  const { v, id, from, to, seq, type, body, sig } = o;
  if (v !== 1) return malformed('v');
  if (typeof id !== 'string' || !isUlid(id)) return malformed('id');
  if (typeof from !== 'string' || !isOrgId(from)) return malformed('from');
  if (typeof to !== 'string' || !isOrgId(to)) return malformed('to');
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return malformed('seq');
  if (typeof type !== 'string' || !isEnvelopeType(type)) return malformed('type');
  if (typeof body !== 'string' || body.length === 0 || !BASE64_RE.test(body)) return malformed('body');
  if (typeof sig !== 'string' || !SIG_RE.test(sig)) return malformed('sig');
  return { v, id, from, to, seq, type, body, sig };
}
