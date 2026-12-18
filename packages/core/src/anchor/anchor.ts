// P1 public anchoring (roadmap §2.2 item 10, design-doc §11.3): the record of a head that was timestamped in a public
// place, and the check that a record is about a given head. Pure and offline. Reaching a timestamping service is the
// network half and lives in `src/state/anchor.ts`: it sends `anchorDigest` and keeps what comes back as an `AnchorRecord`
// and the service's receipt (`rfc3161.ts`). A record may travel with its receipt, and `checkAnchor` then reads the receipt too.
//
// What an anchor shows (D-14, glossary "Anchor"): this head existed by the service's time. It does not show that every
// partner was shown the same head; pinning does that for one partner (P-10), and comparing across partners is P3.
// What leaves: a SHA-256 of the signed head fields. A head holds a log size and a root, so the service learns that one
// site's log had some digest at some time, and nothing else.
import { headSigningFields } from '../log/head';
import type { Sha256Hex } from '../transcript/chain';
import type { Head } from '../types/log';
import { canonicalJson } from '../util/canonical-json';
import { hexToBytes, readTimestampReply } from './rfc3161';

/** Longest `service` or `ref`: a short id and an opaque receipt locator, never a payload. */
export const ANCHOR_TEXT_MAX = 256;

/** The only time spelling: UTC with milliseconds, which `toISOString` writes. One spelling, so strings compare as times. */
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DIGEST = /^[0-9a-f]{64}$/;

/** technical-doc §3.5 style: stored values carry `v` (CLAUDE.md §4.5). */
export interface AnchorRecord {
  v: 1;
  /** Which public place holds the timestamp, as a short id. Opaque to this file. */
  service: string;
  /** SHA-256 hex of `anchorText(head)`: the only thing that was sent. */
  digest: string;
  /** Where to find the receipt in that place (a transaction or receipt id). Opaque to this file. */
  ref: string;
  /** The service's time for the stamp, `YYYY-MM-DDTHH:MM:SS.mmmZ`. It is the service's clock, not the site's. */
  anchoredAt: string;
}

export type AnchorRefusal =
  | 'malformed'
  | 'digest-mismatch'
  | 'receipt-malformed' // the receipt is not hex, or not a time-stamp reply
  | 'receipt-not-granted' // the service refused, so the reply holds no time
  | 'receipt-digest-mismatch' // the receipt names another digest than the record, or one that is not SHA-256
  | 'receipt-time-mismatch' // the receipt's time is not the record's `anchoredAt`
  | 'receipt-ref-mismatch'; // the receipt's serial number is not the record's `ref`

export type AnchorCheck =
  /** `receipt` is true when a receipt came with the record and agrees with it. The service's signature is not part of it. */
  | { ok: true; service: string; ref: string; anchoredAt: string; receipt?: true }
  | { ok: false; reason: AnchorRefusal };

/** The `ref` an RFC 3161 receipt gets: the token's serial number, which with the service names the token. */
export const receiptRef = (serial: string): string => `serial:${serial}`;

/** The exact text that is hashed: canonical JSON of the head's signed fields (`HEAD_SIGNED_FIELDS`), without `sig`. */
export function anchorText(head: Head): string {
  return canonicalJson(headSigningFields(head));
}

export const anchorDigest = (head: Head, sha256Hex: Sha256Hex): string => sha256Hex(anchorText(head));

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= ANCHOR_TEXT_MAX;

/** A record built from what a service returned. Throws RangeError on a malformed input: a bad record must never be stored. */
export function makeAnchorRecord(
  head: Head,
  service: string,
  ref: string,
  anchoredAt: string,
  sha256Hex: Sha256Hex,
): AnchorRecord {
  if (!isText(service) || !isText(ref) || !ISO_MS.test(anchoredAt)) throw new RangeError('anchor: malformed service result');
  return { v: 1, service, digest: anchorDigest(head, sha256Hex), ref, anchoredAt };
}

const KEYS = ['anchoredAt', 'digest', 'ref', 'service', 'v'];

/** Field-by-field validation of a record from outside (a file, a message). Undefined means: not a record. */
export function parseAnchorRecord(v: unknown): AnchorRecord | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== KEYS.join()) return undefined; // exactly these five fields
  const { service, digest, ref, anchoredAt } = o;
  if (o['v'] !== 1 || !isText(service) || !isText(ref)) return undefined;
  if (typeof digest !== 'string' || !DIGEST.test(digest)) return undefined;
  if (typeof anchoredAt !== 'string' || !ISO_MS.test(anchoredAt)) return undefined;
  return { v: 1, service, digest, ref, anchoredAt };
}

/** Does the receipt (hex of a time-stamp reply) say what the record says? It reads the reply; the service's signature is not checked. */
function checkReceipt(parsed: AnchorRecord, receiptHex: string): AnchorRefusal | undefined {
  const bytes = hexToBytes(receiptHex);
  const reply = bytes === undefined ? undefined : readTimestampReply(bytes);
  if (reply === undefined) return 'receipt-malformed';
  if (reply.token === undefined) return 'receipt-not-granted';
  if (!reply.token.sha256 || reply.token.imprint !== parsed.digest) return 'receipt-digest-mismatch';
  if (reply.token.genTime !== parsed.anchoredAt) return 'receipt-time-mismatch';
  return receiptRef(reply.token.serial) === parsed.ref ? undefined : 'receipt-ref-mismatch';
}

/**
 * Is `record` an anchor of exactly this head? Never throws. It does not look the receipt up (that is the service's
 * own check) and it does not compare the service time with the head's `at`: site clocks drift, and a head is
 * "anchored by" the service time whatever its own `at` says. With `receiptHex` (an RFC 3161 reply, `rfc3161.ts`) it also
 * checks that the receipt names this digest, this time and this serial number.
 */
export function checkAnchor(record: unknown, head: Head, sha256Hex: Sha256Hex, receiptHex?: string): AnchorCheck {
  const parsed = parseAnchorRecord(record);
  if (parsed === undefined) return { ok: false, reason: 'malformed' };
  let digest: string;
  try {
    digest = anchorDigest(head, sha256Hex);
  } catch {
    return { ok: false, reason: 'digest-mismatch' }; // a head that cannot be written canonically is not the one that was anchored
  }
  if (digest !== parsed.digest) return { ok: false, reason: 'digest-mismatch' };
  const refusal = receiptHex === undefined ? undefined : checkReceipt(parsed, receiptHex);
  if (refusal !== undefined) return { ok: false, reason: refusal };
  const { service, ref, anchoredAt } = parsed;
  return { ok: true, service, ref, anchoredAt, ...(receiptHex === undefined ? {} : { receipt: true as const }) };
}

/**
 * The record for a head from what a time-stamp service answered (hex of the reply), or undefined when the reply is not a granted
 * SHA-256 stamp of exactly this head. Nothing that fails here is stored, so every stored record agrees with its receipt.
 */
export function recordFromReceipt(head: Head, service: string, receiptHex: string, sha256Hex: Sha256Hex): AnchorRecord | undefined {
  const bytes = hexToBytes(receiptHex);
  const token = bytes === undefined ? undefined : readTimestampReply(bytes)?.token;
  if (token === undefined || !token.sha256 || token.imprint !== anchorDigest(head, sha256Hex)) return undefined;
  try {
    return makeAnchorRecord(head, service, receiptRef(token.serial), token.genTime, sha256Hex);
  } catch {
    return undefined;
  }
}
