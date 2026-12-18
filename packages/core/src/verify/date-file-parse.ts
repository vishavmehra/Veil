// The verified-date file (roadmap §2.2 item 10, open verifier): what one company can hand to anybody so that the date can
// be checked with no Veil site. It is the proof exactly as it travels between sites (D-34: the proof, the log leaf it
// is about, the signed head that includes the leaf and the path to it) plus the key the head is signed with, so the
// head's signature can be checked by someone who holds no pairing. Everything in it is already shared with the partner:
// no task, no estimate, no salt of the plan. The leaf's own salt is in it, as on the wire.
//
// Parsing is field by field because the file comes from outside. Pure (P-8).
import type { AnchorRecord } from '../anchor/anchor';
import { parseAnchorRecord } from '../anchor/anchor';
import { hexToBytes } from '../anchor/rfc3161';
import type { BoundProof } from '../types/schedule';
import type { ConsistencyProof, Head, InclusionProof, Leaf } from '../types/log';

/** A proof as it travels: the core proof, the leaf the head includes, and optionally how the head extends an earlier one. */
export interface DateProof extends BoundProof {
  leaf: Leaf;
  consistency?: ConsistencyProof;
}

/** A sub-supplier's date forwarded inside the supplier's own (two hops, D-20): one more proof and the key that signs its head. */
export interface UpstreamDateProof {
  proof: DateProof;
  signKey: string;
}

export interface DateFile {
  v: 1;
  /** Ed25519 public key of the head's signer, hex. Its hash is `proof.head.org`, so the key and the log owner cannot be swapped. */
  signKey: string;
  proof: DateProof;
  /** A sub-supplier's date, when the supplier's plan used one. Never nested further. */
  upstream?: UpstreamDateProof;
  /** A public timestamp of `proof.head`, when someone anchored it. */
  anchor?: AnchorRecord;
  /** The service's own reply for that timestamp (an RFC 3161 reply, hex), when this site kept it. Only with `anchor`. */
  anchorReceipt?: string;
}

const DEC = /^(0|[1-9][0-9]*)$/;
const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isDec = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && DEC.test(v);
const isHex = (v: unknown, n: number): v is string => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const isShort = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isPath = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 64 && v.every(isDec);

/** Every leaf type the log can hold. A `Record` over the union fails to compile if a type is added and not listed here. */
const LEAF_TYPES: Record<Leaf['type'], true> = {
  'issue.created': true,
  'issue.transitioned': true,
  'issue.estimate': true,
  'issue.link': true,
  'approval.added': true,
  'snapshot.schedule': true,
  'key.rotated': true,
  'transcript.closed': true,
};

/** A head as stored and sent: exactly these five fields. */
export function parseHead(v: unknown): Head | undefined {
  if (!isObj(v)) return undefined;
  const { org, size, root, at, sig } = v;
  if (!isHex(org, 32) || !isCount(size) || !isDec(root) || !isShort(at, 40) || !isHex(sig, 128)) return undefined;
  return { org, size, root, at, sig };
}

function asInclusion(v: unknown): InclusionProof | undefined {
  if (!isObj(v) || !isCount(v['seq']) || !isCount(v['size']) || !isPath(v['path'])) return undefined;
  return { seq: v['seq'], size: v['size'], path: v['path'] };
}

export function asConsistency(v: unknown): ConsistencyProof | undefined {
  if (!isObj(v) || !isCount(v['from']) || !isCount(v['to']) || !isPath(v['path'])) return undefined;
  return { from: v['from'], to: v['to'], path: v['path'] };
}

function asLeaf(v: unknown): Leaf | undefined {
  if (!isObj(v)) return undefined;
  const { seq, type, subject, actorHash, sourceAt, sourceId, digest, salt } = v;
  if (!isCount(seq) || !isCount(sourceAt) || !isDec(digest)) return undefined;
  if (typeof type !== 'string' || !Object.hasOwn(LEAF_TYPES, type)) return undefined;
  if (!isShort(subject, 128) || !isShort(actorHash, 128) || !isShort(sourceId, 128) || !isShort(salt, 64)) return undefined;
  return { seq, type: type as Leaf['type'], subject, actorHash, sourceAt, sourceId, digest, salt };
}

function asProof(v: unknown): DateProof | undefined {
  if (!isObj(v)) return undefined;
  const head = parseHead(v['head']);
  const snapshotLeaf = asInclusion(v['snapshotLeaf']);
  const leaf = asLeaf(v['leaf']);
  const consistency = v['consistency'] === undefined ? undefined : asConsistency(v['consistency']);
  const { id, circuitId, commitment, boundDays, proof, publicSignals } = v;
  if (head === undefined || snapshotLeaf === undefined || leaf === undefined) return undefined;
  if (v['consistency'] !== undefined && consistency === undefined) return undefined;
  if (!isShort(id, 40) || !isHex(circuitId, 64) || !isDec(commitment) || !isCount(boundDays) || !isObj(proof)) return undefined;
  if (!Array.isArray(publicSignals) || publicSignals.length !== 4 || !publicSignals.every(isDec)) return undefined;
  return {
    id,
    circuitId,
    head,
    snapshotLeaf,
    leaf,
    commitment,
    boundDays,
    proof,
    publicSignals: publicSignals as string[],
    ...(consistency === undefined ? {} : { consistency }),
  };
}

/** A parsed file, or undefined for anything that is not one. Never throws. */
export function parseDateFile(v: unknown): DateFile | undefined {
  if (!isObj(v) || v['v'] !== 1 || typeof v['signKey'] !== 'string' || !HEX64.test(v['signKey'])) return undefined;
  const proof = asProof(v['proof']);
  if (proof === undefined) return undefined;
  let upstream: UpstreamDateProof | undefined;
  if (v['upstream'] !== undefined) {
    const u = v['upstream'];
    const inner = isObj(u) ? asProof(u['proof']) : undefined;
    if (isObj(u) && isObj(u['proof']) && u['proof']['upstream'] !== undefined) return undefined; // two hops at most
    const key = isObj(u) ? u['signKey'] : undefined;
    if (inner === undefined || typeof key !== 'string' || !HEX64.test(key)) return undefined;
    upstream = { proof: inner, signKey: key };
  }
  let anchor: AnchorRecord | undefined;
  if (v['anchor'] !== undefined) {
    anchor = parseAnchorRecord(v['anchor']);
    if (anchor === undefined) return undefined;
  }
  const anchorReceipt = parseReceiptHex(v['anchorReceipt'], anchor !== undefined);
  if (anchorReceipt === null) return undefined;
  return {
    v: 1,
    signKey: v['signKey'],
    proof,
    ...(upstream === undefined ? {} : { upstream }),
    ...(anchor === undefined ? {} : { anchor }),
    ...(anchorReceipt === undefined ? {} : { anchorReceipt }),
  };
}

/** An optional receipt: undefined when absent, the text when it is hex of a size a receipt can have, null when it is anything else or has no record. */
export function parseReceiptHex(v: unknown, haveRecord: boolean): string | undefined | null {
  if (v === undefined) return undefined;
  return haveRecord && typeof v === 'string' && v.length > 0 && hexToBytes(v) !== undefined ? v : null;
}

/** The same, from the text of a file. */
export function parseDateFileText(text: string): DateFile | undefined {
  try {
    return parseDateFile(JSON.parse(text));
  } catch {
    return undefined;
  }
}
