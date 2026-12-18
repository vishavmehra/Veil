// technical-doc §3.3: the transcript is a hash chain. Each entry's hash covers its content and the previous hash,
// so changing any entry breaks verification at that entry (AT-09). The hash function is injected (P-8).
import type { AnswerValue, TranscriptEntry } from '../types/answer';
import { canonicalJson } from '../util/canonical-json';

/** SHA-256 of the UTF-8 bytes of `text`, as lowercase hex. */
export type Sha256Hex = (text: string) => string;

/** What a caller supplies for a new entry; position and hashes are assigned here. */
export type TranscriptFields = Omit<TranscriptEntry, 'n' | 'prevHash' | 'hash'>;

export type ChainCheck = { ok: true } | { ok: false; at: number };

/** `prevHash` of entry 0. */
export const ZERO_HASH = '0'.repeat(64);

/** Every entry field except `hash`. `answer` may be explicitly undefined here; it is then left out of the text. */
type Hashed = Omit<TranscriptEntry, 'hash' | 'answer'> & { answer?: AnswerValue | undefined };

/**
 * The text that is hashed: canonical JSON of every field of the entry except `hash`, named one by one. Fields the
 * type does not know (a storage version tag, say) are ignored rather than trusted into the hash.
 */
function hashInput(e: Hashed): string {
  const { n, ticket, fileHash, probeId, probeText, decision, answer, prevHash } = e;
  return canonicalJson({ n, ticket, fileHash, probeId, probeText, decision, answer, prevHash });
}

/** The entry that follows `prev` (or the first entry, when `prev` is undefined). */
export function appendEntry(
  prev: TranscriptEntry | undefined,
  fields: TranscriptFields,
  sha256Hex: Sha256Hex,
): TranscriptEntry {
  const n = prev === undefined ? 0 : prev.n + 1;
  const prevHash = prev === undefined ? ZERO_HASH : prev.hash;
  const { ticket, fileHash, probeId, probeText, decision, answer } = fields;
  const hash = sha256Hex(hashInput({ n, ticket, fileHash, probeId, probeText, decision, answer, prevHash }));
  return {
    n,
    ticket,
    fileHash,
    probeId,
    probeText,
    decision,
    ...(answer !== undefined ? { answer } : {}),
    prevHash,
    hash,
  };
}

/** True if the entry's stored hash is the hash of its own content. A content that cannot be canonicalised is a mismatch. */
function hashMatches(e: TranscriptEntry, sha256Hex: Sha256Hex): boolean {
  let text: string;
  try {
    text = hashInput(e);
  } catch {
    return false;
  }
  return sha256Hex(text) === e.hash;
}

/**
 * Checks positions, links and hashes from the start. Returns the index of the first entry that fails, whichever
 * field was changed. A chain cut short at the end still verifies: anchoring the length is the caller's job.
 */
export function verifyChain(entries: readonly TranscriptEntry[], sha256Hex: Sha256Hex): ChainCheck {
  let expectedPrev = ZERO_HASH;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e === undefined || e.n !== i || e.prevHash !== expectedPrev || !hashMatches(e, sha256Hex)) {
      return { ok: false, at: i };
    }
    expectedPrev = e.hash;
  }
  return { ok: true };
}
