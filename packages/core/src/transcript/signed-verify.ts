// The offline check of a signed transcript (design-doc §15; the open verifier and the Inspector both run it). Everything a stranger
// can check from the file alone: the chain, that it ends where the owner said it ends, the owner's signature, and, when the file
// says the exchange was closed, that the closing leaf is in the owner's signed log and commits to this very ending.
//
// Every check runs, so a reader sees every failure (the same rule as `verifyDateFile`). Pure (P-8): hashes and signatures are passed in.
import { checkAnchor } from '../anchor/anchor';
import { checkLeafDisclosure } from '../log/disclosure';
import type { HashNode } from '../log/hash';
import type { Head, Leaf } from '../types/log';
import { verifyChain, type Sha256Hex } from './chain';
import { chainEnd, closedDigestText } from './closure';
import type { SignedTranscript } from './signed';
import { transcriptSigningText } from './signed';

export interface TranscriptPrims {
  sha256Hex: Sha256Hex;
  hashNode: HashNode;
  /** `hashLeaf(packLeaf(leaf, sha248))`. May throw on a leaf that cannot be packed. */
  leafHash: (leaf: Leaf) => bigint;
  /** Ed25519 check of the UTF-8 bytes of `text` against a public key (hex) and a signature (hex). False, never a throw. */
  textSigOk: (signKeyHex: string, text: string, sigHex: string) => boolean;
  /** Ed25519 check of a head's signed fields against a public key (hex). False, never a throw. */
  headSigOk: (signKeyHex: string, head: Head) => boolean;
  /** The organisation id a public key names, or undefined for something that is not a key. */
  orgOf: (signKeyHex: string) => string | undefined;
  /** SHA-248 of the UTF-8 bytes of `text`, as the decimal string a leaf keeps in `digest`. */
  digestOf: (text: string) => string;
}

export type TranscriptCheckId =
  | 'chain' // each entry's hash covers its content and the entry before it
  | 'ending' // the signed length and last hash are the ones the entries have: nothing added, nothing cut off
  | 'key' // the signing key is the one the owner's company id names
  | 'signature' // the owner signed the two companies, the ticket, the ending and the time
  | 'closed-head' // the head that includes the closing leaf is signed by the owner's key
  | 'closed-inclusion' // the closing leaf is part of that head's history
  | 'closed-leaf' // that leaf is a closing leaf for this owner, ticket and ending
  | 'closed-anchor'; // a public timestamp, when the file carries one, is of exactly that head

export type TranscriptCheckStatus = 'pass' | 'fail' | 'skipped';

export interface TranscriptCheck {
  id: TranscriptCheckId;
  status: TranscriptCheckStatus;
  /** A short machine code for a failure. Never data from the file. */
  reason?: string;
  /** For `chain`: the position of the first entry that fails. */
  at?: number;
}

export interface TranscriptFacts {
  owner: string;
  partner: string;
  scope: string;
  entries: number;
  released: number;
  refused: number;
  finalHash: string;
  signedAt: string;
  /** True when the file carries a closing leaf and every `closed-*` check passed. */
  closed: boolean;
  /** The public timestamp of the head that holds the closing record, when the file has one and it matches. `receipt`: the service's reply came with it and agrees. */
  anchor?: { service: string; ref: string; anchoredAt: string; receipt?: true };
}

export interface TranscriptVerdict {
  /** True when no check failed. A skipped check is not a pass and not a failure. */
  ok: boolean;
  checks: TranscriptCheck[];
  /** Absent when a check failed: a failing file states no facts. */
  facts?: TranscriptFacts;
}

const pass = (id: TranscriptCheckId): TranscriptCheck => ({ id, status: 'pass' });
const fail = (id: TranscriptCheckId, reason: string, extra: Partial<TranscriptCheck> = {}): TranscriptCheck => ({ id, status: 'fail', reason, ...extra });

/** Runs one check; whatever it throws is a failure with a fixed reason, never a crash. */
function run(id: TranscriptCheckId, f: () => TranscriptCheck): TranscriptCheck {
  try {
    return f();
  } catch {
    return fail(id, 'error');
  }
}

/** Every check that can be made with the file alone. `ok` is false if any check fails. */
export function verifySignedTranscript(doc: SignedTranscript, prims: TranscriptPrims): TranscriptVerdict {
  const { owner, scope, entries } = doc;
  const checks: TranscriptCheck[] = [];

  checks.push(
    run('chain', () => {
      const c = verifyChain(entries, prims.sha256Hex);
      return c.ok ? pass('chain') : fail('chain', 'broken', { at: c.at });
    }),
  );
  checks.push(
    run('ending', () => {
      const end = chainEnd(entries);
      if (doc.count !== end.count) return fail('ending', 'length-differs');
      return doc.finalHash === end.finalHash ? pass('ending') : fail('ending', 'last-hash-differs');
    }),
  );
  checks.push(run('key', () => (prims.orgOf(owner.signKey) === owner.org ? pass('key') : fail('key', 'key-is-not-the-owner'))));
  checks.push(
    run('signature', () =>
      prims.textSigOk(owner.signKey, transcriptSigningText(doc), doc.sig) ? pass('signature') : fail('signature', 'not-signed-by-the-owner'),
    ),
  );

  const closed = doc.closed;
  if (closed === undefined) {
    checks.push({ id: 'closed-leaf', status: 'skipped' });
  } else {
    checks.push(
      run('closed-head', () =>
        closed.head.org === owner.org && prims.headSigOk(owner.signKey, closed.head) ? pass('closed-head') : fail('closed-head', 'not-signed-by-the-owner'),
      ),
    );
    checks.push(
      run('closed-inclusion', () => {
        // The head's signature is its own check above; here only that the leaf is in the history the head covers.
        const c = checkLeafDisclosure(
          { v: 1, head: closed.head, leaf: closed.leaf, inclusion: closed.inclusion },
          { leafHash: prims.leafHash, hashNode: prims.hashNode, headTrusted: () => true },
        );
        return c.ok ? pass('closed-inclusion') : fail('closed-inclusion', c.reason);
      }),
    );
    checks.push(
      run('closed-leaf', () => {
        if (closed.leaf.type !== 'transcript.closed') return fail('closed-leaf', 'not-a-closing-leaf');
        if (closed.leaf.subject !== scope) return fail('closed-leaf', 'other-ticket');
        // The ending the leaf commits to is the file's own ending, recomputed here, not the signed fields on trust.
        const end = chainEnd(entries);
        const want = prims.digestOf(closedDigestText({ owner: owner.org, scope, count: end.count, finalHash: end.finalHash }));
        return closed.leaf.digest === want ? pass('closed-leaf') : fail('closed-leaf', 'other-ending');
      }),
    );
  }

  let anchored: TranscriptFacts['anchor'];
  if (closed !== undefined) {
    if (closed.anchor === undefined) checks.push({ id: 'closed-anchor', status: 'skipped' });
    else {
      const record = closed.anchor;
      checks.push(
        run('closed-anchor', () => {
          const c = checkAnchor(record, closed.head, prims.sha256Hex, closed.anchorReceipt);
          if (!c.ok) return fail('closed-anchor', c.reason);
          anchored = { service: c.service, ref: c.ref, anchoredAt: c.anchoredAt, ...(c.receipt === true ? { receipt: true as const } : {}) };
          return pass('closed-anchor');
        }),
      );
    }
  }

  const ok = checks.every((c) => c.status !== 'fail');
  if (!ok) return { ok, checks };
  const end = chainEnd(entries);
  const facts: TranscriptFacts = {
    owner: owner.org,
    partner: doc.partner.org,
    scope,
    entries: end.count,
    released: entries.filter((e) => e.decision.kind === 'release').length,
    refused: entries.filter((e) => e.decision.kind === 'refuse').length,
    finalHash: end.finalHash,
    signedAt: doc.at,
    closed: closed !== undefined,
    ...(anchored === undefined ? {} : { anchor: anchored }),
  };
  return { ok, checks, facts };
}
