// What the open verifier does with a file, with no page around it: the checks of its two kinds of file, and the pinned keys they use. Kept apart
// from the DOM (`main.ts`) so a test can run exactly this against the real snarkjs script.
//
// Nothing here talks to a network, a store or a clock: a file goes in as text, a verdict comes out.
import {
  anchorDigest,
  canonicalJson,
  headSigningFields,
  packLeaf,
  parseDateFileText,
  parseHead,
  parseSignedTranscriptText,
  verifyDateFileText,
  verifySignedTranscript,
  type BoundCircuit,
  type DateFilePrims,
  type DateFileVerdict,
  type Head,
  type SignedTranscript,
  type TranscriptPrims,
  type TranscriptVerdict as SignedTranscriptVerdict,
} from '@veil/core';
import { hashLeaf, hashNode, orgIdOf, sha248, sha256Hex, unhex, utf8, verify } from '@veil/crypto';
import parallelIdText from '../circuits/build/circuitId.txt?raw';
import staffedIdText from '../circuits/build/circuitId_staffed.txt?raw';
import parallelVkeyText from '../circuits/build/vkey.json?raw';
import staffedVkeyText from '../circuits/build/vkey_staffed.json?raw';
import { parseTranscriptText, verifyEntries } from '../static/shared/transcript';
import { groth16Verifier, type Snarkjs } from './snark';

/** A verification key this page holds: its circuit, the id the build pinned for it (technical-doc §5.11), and its bytes. */
export interface PinnedKey {
  circuit: BoundCircuit;
  id: string;
  text: string;
}

/**
 * The keys this page holds, one per schedule-bound circuit (P1 item 3): a date names the one it was made for, and is checked
 * against that key only. Each id is the one the build wrote beside the key (`circuitId*.txt`, committed, the same value the
 * backend pins in src/store/vkey.ts); a key whose bytes do not hash to it never verifies anything.
 */
export const PINNED_KEYS: readonly PinnedKey[] = [
  { circuit: 'parallel', id: parallelIdText.trim(), text: parallelVkeyText },
  { circuit: 'staffed', id: staffedIdText.trim(), text: staffedVkeyText },
];

/** Which circuit a pinned id is for, so which statement a date checked under it makes; undefined for any other id. */
export const circuitOfId = (id: string): BoundCircuit | undefined => PINNED_KEYS.find((k) => k.id === id)?.circuit;

export type TranscriptVerdict =
  | { kind: 'invalid' }
  | { kind: 'broken'; at: number }
  | { kind: 'intact'; entries: number; released: number; refused: number; finalHash: string | undefined };

/** The hash chain of a transcript export. A chain cut short at the end still checks (see `verifyChain`). */
export function checkTranscriptText(text: string): TranscriptVerdict {
  const entries = parseTranscriptText(text);
  if (entries === undefined) return { kind: 'invalid' };
  const v = verifyEntries(entries);
  if (!v.ok) return 'at' in v ? { kind: 'broken', at: v.at } : { kind: 'invalid' };
  return {
    kind: 'intact',
    entries: entries.length,
    released: entries.filter((e) => e.decision.kind === 'release').length,
    refused: entries.filter((e) => e.decision.kind === 'refuse').length,
    finalHash: entries[entries.length - 1]?.hash,
  };
}

/**
 * A transcript file of either kind. A signed export (`v: 2`) gets every check the file allows: chain, where it ends, the owner's
 * key and signature, and the closing record when it carries one. An older unsigned file gets the chain only, as above.
 */
export type TranscriptFileReport =
  | { kind: 'signed'; doc: SignedTranscript; verdict: SignedTranscriptVerdict; receipt?: ReceiptInfo }
  | { kind: 'unsigned'; verdict: TranscriptVerdict };

/** The same bytes the sites sign: canonical JSON of the head's signed fields. A malformed key or signature is `false`. */
const headSigOk: DateFilePrims['headSigOk'] = (signKey, head) => {
  try {
    return verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKey));
  } catch {
    return false;
  }
};

const orgOf: DateFilePrims['orgOf'] = (signKey) => {
  try {
    return orgIdOf(unhex(signKey));
  } catch {
    return undefined;
  }
};

const textSigOk: TranscriptPrims['textSigOk'] = (signKey, text, sigHex) => {
  try {
    return verify(unhex(sigHex), utf8(text), unhex(signKey));
  } catch {
    return false;
  }
};

const TRANSCRIPT_PRIMS: TranscriptPrims = {
  sha256Hex,
  hashNode,
  leafHash: (leaf) => hashLeaf(packLeaf(leaf, sha248)),
  textSigOk,
  headSigOk,
  orgOf,
  digestOf: (text) => sha248(text).toString(),
};

/**
 * What a person needs to check a public timestamp with the service's own tools (roadmap §2.2 item 10): the digest that was
 * stamped, and the service's reply to save as a file. Only present when the receipt in the file agreed with the file.
 */
export interface ReceiptInfo {
  digest: string;
  receiptHex: string;
}

export function checkTranscriptFile(text: string): TranscriptFileReport {
  const doc = parseSignedTranscriptText(text);
  if (doc === undefined) return { kind: 'unsigned', verdict: checkTranscriptText(text) };
  const verdict = verifySignedTranscript(doc, TRANSCRIPT_PRIMS);
  const { closed } = doc;
  const receipt: ReceiptInfo | undefined =
    verdict.facts?.anchor?.receipt === true && closed?.anchorReceipt !== undefined
      ? { digest: anchorDigest(closed.head, sha256Hex), receiptHex: closed.anchorReceipt }
      : undefined;
  return { kind: 'signed', doc, verdict, ...(receipt === undefined ? {} : { receipt }) };
}

export interface DateFileReport {
  verdict: DateFileVerdict;
  /** The optional earlier head was given but is not a head, so it was not used. */
  earlierInvalid: boolean;
  /** Set when the file's public timestamp came with its receipt and the receipt agrees with the file. */
  receipt?: ReceiptInfo;
}

export interface Verifier {
  checkDateFile(text: string, earlierText?: string): Promise<DateFileReport>;
}

/** `snarkjs` is the browser global the page loads before this code; a test passes the same script, loaded the same way. */
export function makeVerifier(snarkjs: Snarkjs): Verifier {
  // A key that is not the pinned one never verifies anything: the id is the hash of the file's bytes, not a claim in it.
  const pairings = new Map<string, ReturnType<typeof groth16Verifier>>(
    PINNED_KEYS.filter((k) => sha256Hex(k.text) === k.id).map((k) => [k.id, groth16Verifier(snarkjs, JSON.parse(k.text) as unknown)]),
  );
  const prims: DateFilePrims = {
    sha256Hex,
    hashNode,
    leafHash: (leaf) => hashLeaf(packLeaf(leaf, sha248)),
    headSigOk,
    orgOf,
    circuitIds: PINNED_KEYS.map((k) => k.id),
    verifyProof: (signals, proof, circuitId) => pairings.get(circuitId)?.(signals, proof) ?? Promise.resolve(false),
  };
  return {
    async checkDateFile(text, earlierText) {
      let pinned: Head | undefined;
      let earlierInvalid = false;
      if (earlierText !== undefined && earlierText.trim() !== '') {
        pinned = earlierHead(earlierText);
        earlierInvalid = pinned === undefined;
      }
      const verdict = await verifyDateFileText(text, prims, pinned === undefined ? {} : { pinned });
      const file = verdict.facts?.anchor?.receipt === true ? parseDateFileText(text) : undefined;
      const receipt: ReceiptInfo | undefined =
        file?.anchorReceipt === undefined ? undefined : { digest: anchorDigest(file.proof.head, sha256Hex), receiptHex: file.anchorReceipt };
      return { verdict, earlierInvalid, ...(receipt === undefined ? {} : { receipt }) };
    },
  };
}

/** A head file is a head, or a verified-date file / disclosure holding one under `head` or `proof.head`. */
function earlierHead(text: string): Head | undefined {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return undefined;
  }
  const o = typeof doc === 'object' && doc !== null ? (doc as Record<string, unknown>) : {};
  const inner = typeof o['proof'] === 'object' && o['proof'] !== null ? (o['proof'] as Record<string, unknown>)['head'] : undefined;
  return parseHead(doc) ?? parseHead(o['head']) ?? parseHead(inner);
}
