// How long things in flight between two companies may live. CONFIG-GAP: no document gives a number for either
// (flow.md §3.1 and §7.2 say "expiry window" and "until delivered or expired" and stop there). They are local until
// the owner decides them in config-thresholds.md and moves them into `packages/core/src/config.ts` (constraints §1).
import { IDEMPOTENCY_TTL_MS } from '@veil/core';
import { isId } from '../state/keys';

/**
 * CONFIG-GAP: how long a probe may wait. A charged probe nobody answered within this long expires (the charge stands,
 * D-08), and an inbound probe envelope that old is refused on receipt. One day: long enough for an owner who opens
 * the request the next morning, short enough that a question is never answered about a file from last week.
 */
export const PROBE_EXPIRY_MS = 86_400_000;

/**
 * CONFIG-GAP: how long the outbox keeps retrying one envelope before it gives up (D-33). It must stay below
 * IDEMPOTENCY_TTL_MS: after that the receiver forgets the id and a late retry of an envelope it already ran would
 * answer 409 (stale sequence) forever instead of 200 (duplicate).
 */
export const OUTBOX_EXPIRY_MS = 86_400_000;

if (OUTBOX_EXPIRY_MS >= IDEMPOTENCY_TTL_MS) {
  throw new Error('lifetime: OUTBOX_EXPIRY_MS must be below IDEMPOTENCY_TTL_MS');
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The millisecond timestamp in the first ten characters of a ULID, or undefined if `id` is not one. */
export function ulidTimeMs(id: string): number | undefined {
  if (!isId(id)) return undefined;
  let t = 0;
  for (let i = 0; i < 10; i++) t = t * 32 + ALPHABET.indexOf(id.charAt(i));
  return t;
}
