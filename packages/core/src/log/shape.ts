// Strict shape checks for log values that arrive from outside: a leaf, an inclusion proof and a head in another company's
// envelope, or a disclosure file an auditor was handed (technical-doc §4.3 rule 5: typed bodies only). Each returns a fresh
// object holding exactly the known fields, or undefined; none throws. Pure: no clock, no randomness, no I/O.
import type { Head, InclusionProof, Leaf } from '../types/log';
import type { LeafDisclosure } from './disclosure';
import { isLeafType } from './process-rules';


const DEC_RE = /^(0|[1-9][0-9]*)$/;
const HEX_RE = /^[0-9a-f]*$/;
const MAX_PATH = 64;
const MAX_SHORT = 128;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isDec = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && DEC_RE.test(v);
const isHex = (v: unknown, len: number): v is string => typeof v === 'string' && v.length === len && HEX_RE.test(v);
const isShort = (v: unknown, max = MAX_SHORT): v is string => typeof v === 'string' && v.length <= max;

export function asInclusion(v: unknown): InclusionProof | undefined {
  if (!isObj(v) || !isCount(v['seq']) || !isCount(v['size']) || !Array.isArray(v['path'])) return undefined;
  const path = v['path'];
  return path.length <= MAX_PATH && path.every(isDec) ? { seq: v['seq'], size: v['size'], path: path as string[] } : undefined;
}

export function asLeaf(v: unknown): Leaf | undefined {
  if (!isObj(v)) return undefined;
  const { seq, type, subject, actorHash, sourceAt, sourceId, digest, salt } = v;
  if (!isCount(seq) || typeof type !== 'string' || !isLeafType(type) || !isCount(sourceAt)) {
    return undefined;
  }
  if (!isShort(subject) || !isShort(actorHash) || !isShort(sourceId) || !isDec(digest) || !isShort(salt, 64)) {
    return undefined;
  }
  return { seq, type: type as Leaf['type'], subject, actorHash, sourceAt, sourceId, digest, salt };
}

export function asHead(v: unknown): Head | undefined {
  if (!isObj(v)) return undefined;
  const { org, size, root, at, sig } = v;
  if (!isHex(org, 32) || !isCount(size) || !isDec(root) || !isShort(at, 40) || !isHex(sig, 128)) return undefined;
  return { org, size, root, at, sig };
}

/**
 * The file a data owner hands an auditor: one leaf, its inclusion proof and the signed head, plus the public key the head
 * is signed with. The key is only a claim until the reader compares the site id it hashes to with one obtained elsewhere.
 */
export interface DisclosureFile extends LeafDisclosure {
  signKey: string;
}

/** Reads a disclosure file given as JSON text or as an already parsed value. Undefined for anything else. */
export function parseDisclosureFile(input: unknown): DisclosureFile | undefined {
  let doc = input;
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input);
    } catch {
      return undefined;
    }
  }
  if (!isObj(doc) || doc['v'] !== 1 || !isHex(doc['signKey'], 64)) return undefined;
  const head = asHead(doc['head']);
  const leaf = asLeaf(doc['leaf']);
  const inclusion = asInclusion(doc['inclusion']);
  return head && leaf && inclusion ? { v: 1, signKey: doc['signKey'], head, leaf, inclusion } : undefined;
}

/** What a person needs to pick an event from a list: no salt, no digest and no hashed actor (all three go out only on disclosure). */
export type LogEvent = Pick<Leaf, 'seq' | 'type' | 'subject' | 'sourceAt' | 'sourceId'>;

export const eventOf = (leaf: Leaf): LogEvent => ({
  seq: leaf.seq,
  type: leaf.type,
  subject: leaf.subject,
  sourceAt: leaf.sourceAt,
  sourceId: leaf.sourceId,
});
