// Public anchoring (roadmap §2.2 #10, design-doc §11.3): a signed log head, reduced to one SHA-256 digest, is sent to a public
// RFC 3161 time-stamp service, and the service's reply is kept. The reply says the digest existed by the service's time; the
// record built from it (`@veil/core` `AnchorRecord`) is what the open verifier checks. Only the digest leaves: not a head, a
// size, a root, a partner, a ticket or a name (D-90). A stamp is not a data crossing, so it has no ledger entry and no Inspector
// row; it is one log line with the head's size. Nothing here is part of the gate, the evaluator or the ledger, and a failure
// to stamp changes nothing else: every caller carries on.
import { ANCHOR_RECEIPT_MAX_BYTES, ANCHOR_SERVICE, ANCHOR_TIMEOUT_MS, ANCHOR_URL, anchorDigest, buildTimestampRequest, bytesToHex, recordFromReceipt } from '@veil/core';
import type { AnchorRecord, Head } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import type { Deps } from '../deps';
import { K } from './keys';

/** What is kept for one stamped head. `receipt` is the service's reply, hex of its bytes (a few KB). */
export interface StoredAnchor {
  v: 1;
  head: Head;
  record: AnchorRecord;
  receipt: string;
}

/** `known`: stamped before. `unavailable`: this build makes no such request. `failed`: the service did not give a usable stamp this time. */
export type AnchorOutcome = 'stamped' | 'known' | 'unavailable' | 'failed';

/** The stamp kept for exactly this head, or undefined. */
export function anchorOf(deps: Deps, head: Head): Promise<StoredAnchor | undefined> {
  return deps.store.get<StoredAnchor>(K.anchor(anchorDigest(head, sha256Hex)));
}

/**
 * The earliest stamped head of this site's own log (`org`) that includes leaf `seq`, so a closed transcript can carry a head that
 * is both signed by its owner and timestamped. Undefined when none is stamped yet.
 * ponytail: lists every stamp (a few per day at most); an index by size when a log is old enough for that to matter.
 */
export async function stampedHeadIncluding(deps: Deps, org: string, seq: number): Promise<StoredAnchor | undefined> {
  const rows = (await deps.store.list<StoredAnchor>(K.anchorPrefix)).map((r) => r.value);
  return rows.filter((a) => a.head.org === org && a.head.size > seq).sort((a, b) => a.head.size - b.head.size)[0];
}

/**
 * Stamps `head` once. The request is built from the digest alone; the reply is accepted only if it is a granted SHA-256 stamp of
 * exactly that digest, so what is stored always agrees with its receipt. Never throws.
 */
export async function anchorHead(deps: Deps, head: Head): Promise<AnchorOutcome> {
  const fetchTimestamp = deps.platform.fetchTimestamp;
  if (fetchTimestamp === undefined) return 'unavailable';
  try {
    const digest = anchorDigest(head, sha256Hex);
    if ((await deps.store.get(K.anchor(digest))) !== undefined) return 'known';
    const reply = await fetchTimestamp(ANCHOR_URL, buildTimestampRequest(digest), { timeoutMs: ANCHOR_TIMEOUT_MS, maxBytes: ANCHOR_RECEIPT_MAX_BYTES });
    if (reply.status !== 200 || reply.tooLarge === true) {
      deps.log('anchor.failed', { status: reply.status, tooLarge: reply.tooLarge === true });
      return 'failed';
    }
    const receipt = bytesToHex(reply.body);
    const record = recordFromReceipt(head, ANCHOR_SERVICE, receipt, sha256Hex);
    if (record === undefined) {
      deps.log('anchor.failed', { status: reply.status, reply: 'not-a-stamp-of-this-head' });
      return 'failed';
    }
    const stored: StoredAnchor = { v: 1, head, record, receipt };
    await deps.store.createIfAbsent(K.anchor(digest), stored); // two beats at once stamp twice and keep the first: harmless
    deps.log('anchor.stamped', { size: head.size });
    return 'stamped';
  } catch {
    deps.log('anchor.failed', { reason: 'request' }); // a timeout, a refused host or a redirect: the next beat tries again
    return 'failed';
  }
}
