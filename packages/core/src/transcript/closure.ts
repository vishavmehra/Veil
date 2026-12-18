// Closing a ticket's exchange (design-doc §15, technical-doc §3.5 leaf type `transcript.closed`). The data owner appends one
// leaf to its witness log that commits to where the transcript chain ended, tells the asker, and the asker's site appends a
// leaf for the same facts. After that neither company can show a different ending without one of the two logs disagreeing.
//
// A leaf holds a digest, not the facts, so the facts are fixed here: `closedDigestText` is the one text both sides hash, and a
// checker holding a transcript recomputes it. It names the data owner, so the owner's leaf and the asker's leaf carry the same
// digest. Pure (P-8): hashing is passed in by callers.
import type { TranscriptEntry } from '../types/answer';
import type { ConsistencyProof, Head, InclusionProof, Leaf } from '../types/log';
import type { OrgId } from '../types/partner';
import { canonicalJson } from '../util/canonical-json';
import { asInclusion, asLeaf } from '../log/shape';
import { asConsistency, parseHead } from '../verify/date-file-parse';
import { ZERO_HASH } from './chain';

/** What a closing leaf commits to. `owner` is the company whose site holds the transcript. */
export interface ClosedFacts {
  owner: OrgId;
  scope: string;
  /** Number of entries in the chain. */
  count: number;
  /** Hash of the last entry, or `ZERO_HASH` for an empty chain. */
  finalHash: string;
}

/** The text whose SHA-248 (decimal) is `Leaf.digest` of a `transcript.closed` leaf. A new version is a new `v`, never an edit. */
export function closedDigestText(f: ClosedFacts): string {
  return canonicalJson({ kind: 'transcript.closed', v: 1, owner: f.owner, scope: f.scope, count: f.count, finalHash: f.finalHash });
}

/** Where a chain ends. The chain must already have been checked (`verifyChain`); this only reads the end. */
export function chainEnd(entries: readonly TranscriptEntry[]): { count: number; finalHash: string } {
  return { count: entries.length, finalHash: entries[entries.length - 1]?.hash ?? ZERO_HASH };
}

/**
 * What the data owner sends the asker when it closes the exchange: the facts, the owner's closing leaf with its inclusion path,
 * and the signed head that includes it (with a consistency path when the asker holds an earlier head). The leaf carries its own
 * salt, as in a single-event disclosure: it shows this one event of the owner's log and no other.
 */
export interface ClosureNotice {
  kind: 'transcript.closed';
  v: 1;
  scope: string;
  count: number;
  finalHash: string;
  leaf: Leaf;
  inclusion: InclusionProof;
  head: Head;
  consistency?: ConsistencyProof;
}

const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A notice from outside, checked field by field, or undefined. Never throws. Whether it is true is `resolvers/closure`'s job. */
export function parseClosureNotice(v: unknown): ClosureNotice | undefined {
  if (!isObj(v) || v['kind'] !== 'transcript.closed' || v['v'] !== 1) return undefined;
  const { scope, count, finalHash } = v;
  if (typeof scope !== 'string' || scope.length > 64 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    return undefined;
  }
  if (typeof finalHash !== 'string' || !HEX64.test(finalHash)) return undefined;
  const leaf = asLeaf(v['leaf']);
  const inclusion = asInclusion(v['inclusion']);
  const head = parseHead(v['head']);
  const consistency = v['consistency'] === undefined ? undefined : asConsistency(v['consistency']);
  if (leaf === undefined || inclusion === undefined || head === undefined) return undefined;
  if (v['consistency'] !== undefined && consistency === undefined) return undefined;
  return {
    kind: 'transcript.closed',
    v: 1,
    scope,
    count,
    finalHash,
    leaf,
    inclusion,
    head,
    ...(consistency === undefined ? {} : { consistency }),
  };
}
