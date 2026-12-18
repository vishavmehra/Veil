// The signed transcript export (design-doc §14.2 "Export", §15). The data owner's site signs where the chain ends, so the file shows
// three things the bare chain cannot: which company made it, that nothing was added or cut off at the end, and, when the
// exchange was closed, that the same ending sits in the owner's witness log (`closure.ts`).
//
// What is signed is small on purpose: the two companies, the ticket, the length and the last hash, and the time. The last hash
// already covers every entry before it (`chain.ts`), so the signature covers the whole chain without repeating it. Pure (P-8):
// the signing function is passed in, so the secret key stays in the backend (I-8).
import type { TranscriptEntry } from '../types/answer';
import type { AnchorRecord } from '../anchor/anchor';
import type { Head, InclusionProof, Leaf } from '../types/log';
import type { OrgId } from '../types/partner';
import { canonicalJson } from '../util/canonical-json';
import { chainEnd } from './closure';

/** The company that signs, with the public key a checker needs and the fingerprint people compare out of band (flow §1.3). */
export interface TranscriptOwner {
  org: OrgId;
  /** Ed25519 public key, hex. Its hash is `org`, so the key and the company cannot be swapped. */
  signKey: string;
  fingerprint: string;
}

/** The other company. Public facts only. */
export interface TranscriptPartner {
  org: OrgId;
  fingerprint: string;
}

/**
 * The owner's closing leaf, its path, and the owner-signed head that includes it. Present only when it matches this export exactly.
 * `anchor` is a public timestamp of `head` when this site had one by the time of export, and `anchorReceipt` the service's own reply
 * (hex) for it. Neither is signed by the owner: they are checked against the head, whoever added them.
 */
export interface TranscriptClosure {
  leaf: Leaf;
  inclusion: InclusionProof;
  head: Head;
  anchor?: AnchorRecord;
  anchorReceipt?: string;
}

/** File format version 2. Version 1 (`{ v: 1, partner, scope, entries }`) was unsigned and is still read, as unsigned. */
export interface SignedTranscript {
  v: 2;
  owner: TranscriptOwner;
  partner: TranscriptPartner;
  scope: string;
  entries: TranscriptEntry[];
  /** Signed. Must equal `entries.length`. */
  count: number;
  /** Signed. Must equal the hash of the last entry, or 64 zeros for none. */
  finalHash: string;
  /** ISO time of signing, on the owner's clock. */
  at: string;
  closed?: TranscriptClosure;
  /** Ed25519 over `transcriptSigningText`, hex. */
  sig: string;
}

/** The part of the file that is signed. */
export type TranscriptSigned = Pick<SignedTranscript, 'owner' | 'partner' | 'scope' | 'count' | 'finalHash' | 'at'>;

/**
 * The bytes that are signed (canonical JSON, constraints §4). `kind` is a domain tag: this text can never be a head, an envelope
 * or a probe, whose signed texts have other field sets.
 */
export function transcriptSigningText(s: TranscriptSigned): string {
  const { owner, partner, scope, count, finalHash, at } = s;
  return canonicalJson({ kind: 'veil.transcript', v: 2, owner, partner, scope, count, finalHash, at });
}

export interface TranscriptInput {
  owner: TranscriptOwner;
  partner: TranscriptPartner;
  scope: string;
  /** A chain that has already passed `verifyChain`. */
  entries: readonly TranscriptEntry[];
  at: string;
  closed?: TranscriptClosure | undefined;
}

/** Builds and signs the export. `signText` returns the hex Ed25519 signature of the UTF-8 bytes of its argument. */
export function buildSignedTranscript(input: TranscriptInput, signText: (text: string) => string): SignedTranscript {
  const { owner, partner, scope, entries, at, closed } = input;
  const { count, finalHash } = chainEnd(entries);
  const sig = signText(transcriptSigningText({ owner, partner, scope, count, finalHash, at }));
  return {
    v: 2,
    owner,
    partner,
    scope,
    entries: [...entries],
    count,
    finalHash,
    at,
    ...(closed === undefined ? {} : { closed }),
    sig,
  };
}
