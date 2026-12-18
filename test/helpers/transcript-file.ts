// A real signed transcript on real hashes and real signatures, with a real witness log behind its closing leaf. Used by the core
// tests of the check and by the verifier tests, so both attack the same well-formed file.
import {
  appendEntry,
  buildSignedTranscript,
  canonicalJson,
  chainEnd,
  closedDigestText,
  headSigningFields,
  proveInclusion,
  type Head,
  type Leaf,
  type SignedTranscript,
  type TranscriptEntry,
  type TranscriptPrims,
} from '@veil/core';
import { hashNode, hex, orgIdOf, sha248, sha256Hex, sign, unhex, utf8, verify } from '@veil/crypto';
import { keyFrom, leafHashOf, signedHead } from './date-file';

const sig = (text: string, key: Uint8Array): string => hex(sign(utf8(text), key));

/** The primitives the check needs, from the real crypto package. */
export const PRIMS: TranscriptPrims = {
  sha256Hex,
  hashNode,
  leafHash: leafHashOf,
  textSigOk: (signKey, text, sigHex) => {
    try {
      return verify(unhex(sigHex), utf8(text), unhex(signKey));
    } catch {
      return false;
    }
  },
  headSigOk: (signKey, head: Head) => {
    try {
      return verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKey));
    } catch {
      return false;
    }
  },
  orgOf: (signKey) => {
    try {
      return orgIdOf(unhex(signKey));
    } catch {
      return undefined;
    }
  },
  digestOf: (text) => sha248(text).toString(),
};

const PROBES: { text: string; refuse?: boolean; answer?: number }[] = [
  { text: 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]', answer: 2 },
  { text: 'from requests where status == 503 return exists() as bool', answer: 1 },
  { text: 'from requests return authorization', refuse: true },
];

/** A chain like the gate writes it: a decision entry per probe, and a second entry when it was answered. */
export function buildEntries(): TranscriptEntry[] {
  const out: TranscriptEntry[] = [];
  const fileHash = sha256Hex('a trace file');
  const push = (f: Omit<Parameters<typeof appendEntry>[1], 'ticket'>): void => {
    out.push(appendEntry(out[out.length - 1], { ticket: 'ACME-12', ...f }, sha256Hex));
  };
  PROBES.forEach((p, i) => {
    const probeId = `p${i}`;
    if (p.refuse === true) {
      push({ fileHash: '0'.repeat(64), probeId, probeText: p.text, decision: { kind: 'refuse', rule: 'no-output-shape', detail: 'no shape' } });
      return;
    }
    push({ fileHash: '0'.repeat(64), probeId, probeText: p.text, decision: { kind: 'release', costBits: 0 } });
    push({ fileHash, probeId, probeText: p.text, decision: { kind: 'release', costBits: 0 }, answer: p.answer ?? 0 });
  });
  return out;
}

export interface MadeTranscript {
  doc: SignedTranscript;
  secretKey: Uint8Array;
  leaves: Leaf[];
  hashes: bigint[];
}

/** An owner (`byte` makes its key) with a log of `size` leaves, the one at `closeAt` being the closing leaf for `entries`. */
export function makeTranscript(opts: { byte?: number; entries?: TranscriptEntry[]; closed?: boolean; size?: number; closeAt?: number } = {}): MadeTranscript {
  const { byte = 1, closed = true, size = 6, closeAt = 4 } = opts;
  const entries = opts.entries ?? buildEntries();
  const key = keyFrom(byte);
  const org = orgIdOf(key.publicKey);
  const scope = 'ticket:ACME-12';
  const end = chainEnd(entries);
  const leaves: Leaf[] = Array.from({ length: size }, (_, i) => ({
    seq: i,
    type: i === closeAt ? 'transcript.closed' : 'issue.transitioned',
    subject: i === closeAt ? scope : `ISSUE-${i}`,
    actorHash: String(7000 + i),
    sourceAt: Date.UTC(2026, 11, 10, 8, 0, 0) + i * 60_000,
    sourceId: `chg-${byte}-${i}`,
    digest: i === closeAt ? sha248(closedDigestText({ owner: org, scope, ...end })).toString() : String(5000 + i),
    salt: (0x2000 + i).toString(16).padStart(32, '0'),
  }));
  const hashes = leaves.map(leafHashOf);
  const head = signedHead(key, hashes);
  const doc = buildSignedTranscript(
    {
      owner: { org, signKey: hex(key.publicKey), fingerprint: 'aaaaaaaaaaaaaaaa' },
      partner: { org: 'b'.repeat(32), fingerprint: 'bbbbbbbbbbbbbbbb' },
      scope,
      entries,
      at: '2026-12-17T11:00:00.000Z',
      ...(closed ? { closed: { leaf: leaves[closeAt] as Leaf, inclusion: proveInclusion(hashes, closeAt, size, hashNode), head } } : {}),
    },
    (text) => sig(text, key.secretKey),
  );
  return { doc, secretKey: key.secretKey, leaves, hashes };
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const signText = sig;
