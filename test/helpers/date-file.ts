// A real verified-date file on real hashes and real signatures, with the Groth16 part left to the caller (a stand-in
// object here; the committed example and `test/circuits/verifier.examples.test.ts` carry a real proof). Used by the
// core tests of the offline check and the verifier tests, so both attack the same well-formed file.
import {
  canonicalJson,
  headSigningFields,
  packLeaf,
  proveConsistency,
  proveInclusion,
  rootOf,
  type DateFile,
  type DateProof,
  type Head,
  type Leaf,
} from '@veil/core';
import { hashLeaf, hashNode, hex, orgIdOf, sha248, sign, utf8, generateSigningKey, type SigningKey } from '@veil/crypto';

/** What the stand-in verifier accepts. */
export const GOOD_PROOF = { pi_a: ['1', '2', '1'], protocol: 'groth16', stand: 'in' } as const;
export const CIRCUIT_ID = 'c'.repeat(64);

export const leafHashOf = (leaf: Leaf): bigint => hashLeaf(packLeaf(leaf, sha248));

export const keyFrom = (byte: number): SigningKey => generateSigningKey((n) => new Uint8Array(n).fill(byte));

export function signedHead(key: SigningKey, leafHashes: readonly bigint[], at = '2026-12-17T10:00:00.000Z'): Head {
  const unsigned = { org: orgIdOf(key.publicKey), size: leafHashes.length, root: rootOf(leafHashes, hashNode).toString(), at };
  const sig = hex(sign(utf8(canonicalJson(headSigningFields({ ...unsigned, sig: '' }))), key.secretKey));
  return { ...unsigned, sig };
}

export interface BuiltLog {
  key: SigningKey;
  leaves: Leaf[];
  hashes: bigint[];
}

/** `size` leaves, the one at `snapAt` being the schedule snapshot with `commitment` as its digest. */
export function buildLog(byte: number, size: number, snapAt: number, commitment: string): BuiltLog {
  const leaves: Leaf[] = Array.from({ length: size }, (_, i) => ({
    seq: i,
    type: i === snapAt ? 'snapshot.schedule' : 'issue.transitioned',
    subject: i === snapAt ? 'snap-1' : `ISSUE-${i}`,
    actorHash: String(7000 + i),
    sourceAt: Date.UTC(2026, 11, 10, 8, 0, 0) + i * 60_000,
    sourceId: `chg-${byte}-${i}`,
    digest: i === snapAt ? commitment : String(5000 + i),
    salt: (0x2000 + i).toString(16).padStart(32, '0'),
  }));
  return { key: keyFrom(byte), leaves, hashes: leaves.map(leafHashOf) };
}

export interface MadeFile {
  file: DateFile;
  log: BuiltLog;
  /** A head of an earlier, shorter log that `file.proof.head` extends, and the path that shows it. */
  earlier: Head;
}

export function makeDateFile(opts: { byte?: number; size?: number; snapAt?: number; days?: number; commitment?: string; earlierSize?: number } = {}): MadeFile {
  const { byte = 1, size = 9, snapAt = 5, days = 7, commitment = '123456789012345678901234567890', earlierSize = 4 } = opts;
  const log = buildLog(byte, size, snapAt, commitment);
  const head = signedHead(log.key, log.hashes);
  const proof: DateProof = {
    id: `P${byte}`,
    circuitId: CIRCUIT_ID,
    head,
    snapshotLeaf: proveInclusion(log.hashes, snapAt, size, hashNode),
    leaf: log.leaves[snapAt] as Leaf,
    commitment,
    boundDays: days,
    proof: { ...GOOD_PROOF },
    publicSignals: [commitment, '424242', '3', String(days)],
    consistency: proveConsistency(log.hashes, earlierSize, size, hashNode),
  };
  const earlier = signedHead(log.key, log.hashes.slice(0, earlierSize), '2026-12-16T10:00:00.000Z');
  return { file: { v: 1, signKey: hex(log.key.publicKey), proof }, log, earlier };
}
