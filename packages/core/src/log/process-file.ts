// Reading a process proof file (P2, docs/plans/p2-process-absence-proofs.md §6). A file comes from outside the site, so every
// field is checked for type and size before anything is hashed, and only known fields are kept. Same shape rules and the same
// caps as `src/resolvers/proof.ts` applies to a leaf that arrives in an envelope. Pure: JSON text in, a typed file or nothing out.
import { PROCESS_PROOF_MAX_LEAVES } from '../config';
import type { Head, Leaf } from '../types/log';
import type { ProcessProof, ProcessProofFile, ProcessRule } from '../types/process';
import { isLeafType, isProcessRule } from './process-rules';

const DEC = /^(0|[1-9][0-9]*)$/;
const KEY = /^[0-9a-f]{64}$/;
const MAX_PATH = 128;
const MAX_TEXT = 128;
const MAX_SALT = 64; // a salt is LEAF_SALT_BITS (128) bits as hex: 32 characters

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : undefined);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT;
const decimal = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && DEC.test(v);

function asHead(v: unknown): Head | undefined {
  const h = obj(v);
  if (h === undefined) return undefined;
  const { org, size, root, at, sig } = h;
  return text(org) && count(size) && decimal(root) && text(at) && text(sig) ? { org, size, root, at, sig } : undefined;
}

function asLeaf(v: unknown): Leaf | undefined {
  const l = obj(v);
  if (l === undefined) return undefined;
  const { seq, type, subject, actorHash, sourceAt, sourceId, digest, salt } = l;
  if (!count(seq) || !isLeafType(type) || !count(sourceAt)) return undefined;
  if (!text(subject) || !text(actorHash) || !text(sourceId) || !decimal(digest) || typeof salt !== 'string' || salt.length > MAX_SALT) return undefined;
  return { seq, type, subject, actorHash, sourceAt, sourceId, digest, salt };
}

function asProof(v: unknown): ProcessProof | undefined {
  const p = obj(v);
  if (p === undefined || p['v'] !== 1) return undefined;
  const head = asHead(p['head']);
  const { rule, from, to, leaves, path } = p;
  if (head === undefined || !isProcessRule(rule) || !count(from) || !count(to)) return undefined;
  if (!Array.isArray(leaves) || leaves.length > PROCESS_PROOF_MAX_LEAVES) return undefined;
  if (!Array.isArray(path) || path.length > MAX_PATH || !path.every(decimal)) return undefined;
  const read = leaves.map(asLeaf);
  if (read.some((l) => l === undefined)) return undefined;
  const rebuilt: ProcessRule = rule.kind === 'never' ? { kind: 'never', type: rule.type } : { kind: 'needs-earlier', trigger: rule.trigger, needs: rule.needs, sameSubject: rule.sameSubject };
  return { v: 1, head, rule: rebuilt, from, to, leaves: read as Leaf[], path: path as string[] };
}

/** The file written by the "process proof" export, or undefined for anything else. Unknown fields are dropped. */
export function parseProcessProofFile(source: string): ProcessProofFile | undefined {
  let doc: unknown;
  try {
    doc = JSON.parse(source);
  } catch {
    return undefined;
  }
  const f = obj(doc);
  if (f === undefined || f['v'] !== 1 || typeof f['signKey'] !== 'string' || !KEY.test(f['signKey'])) return undefined;
  const proof = asProof(f['proof']);
  return proof === undefined ? undefined : { v: 1, signKey: f['signKey'], proof };
}
