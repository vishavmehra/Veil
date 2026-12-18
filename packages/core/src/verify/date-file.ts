// The offline check of a verified-date file (roadmap §2.2 item 10, the open verifier). Everything a stranger can check with the
// file, the signer's public key (in the file) and the pinned verification keys, in the order of D-34 (cheapest and most
// decisive first), minus what needs the receiving site: which question was asked, how fresh the plan must be, and the pin.
//
// Every check runs, so a reader sees every failure, not only the first. A failing file states no date (`facts` is absent).
// Pure (P-8): hashing, signatures and the pairing check are passed in; the file says what to check, never how to trust it.
import { checkAnchor } from '../anchor/anchor';
import { LADDER_DAYS } from '../config';
import { boundCoversUpstream } from '../schedule/upstream';
import { checkLeafDisclosure } from '../log/disclosure';
import type { HashNode } from '../log/hash';
import { checkHead } from '../log/head';
import type { Sha256Hex } from '../transcript/chain';
import type { Head, Leaf } from '../types/log';
import { parseDateFileText, type DateFile, type DateProof } from './date-file-parse';

export interface DateFilePrims {
  sha256Hex: Sha256Hex;
  hashNode: HashNode;
  /** `hashLeaf(packLeaf(leaf, sha248))`. May throw on a leaf that cannot be packed. */
  leafHash: (leaf: Leaf) => bigint;
  /** Ed25519 check of the head's signed fields against a public key (hex). False, never a throw, for anything unreadable. */
  headSigOk: (signKeyHex: string, head: Head) => boolean;
  /** The organisation id a public key names, or undefined for something that is not a key. */
  orgOf: (signKeyHex: string) => string | undefined;
  /**
   * Ids of the verification keys this verifier holds (SHA-256 of each file): one per schedule-bound circuit it accepts (P1
   * item 3: parallel and staffed). A proof for any other circuit is refused.
   */
  circuitIds: readonly string[];
  /**
   * The pairing check of `proof` against the held key whose id is `circuitId` (the one the proof names, already found in
   * `circuitIds`). May reject on input it cannot read; that counts as "does not verify".
   */
  verifyProof: (publicSignals: string[], proof: unknown, circuitId: string) => Promise<boolean>;
}

export interface DateFileOptions {
  /** A head of this company's log that the checker already holds. The file's head must extend it (or be it). */
  pinned?: Head;
}

export type CheckId =
  | 'file' // the file has the right shape
  | 'key' // the signing key is the one the log's owner id names
  | 'signature' // the head is signed by that key
  | 'inclusion' // the plan's entry is in the log the head covers
  | 'commitment' // that entry is a plan snapshot, and it is the plan the proof is about
  | 'step' // the date is a rung of the ladder and is the one the proof states
  | 'circuit' // the proof is for a circuit this verifier holds a key for
  | 'proof' // the pairing check
  | 'history' // the head extends one the checker holds
  | 'anchor' // the head's digest is the one a public timestamp holds
  | 'chain'; // a sub-supplier's date: another organisation's, and not later than the supplier's own

export type CheckStatus = 'pass' | 'fail' | 'skipped';

export interface CheckResult {
  id: CheckId;
  /** `date` is the supplier's own proof; `sub` is the sub-supplier's inside it. */
  of: 'date' | 'sub';
  status: CheckStatus;
  /** A short machine code for a failure (`rollback`, `leaf-not-in-log`, ...). Never data from the file. */
  reason?: string;
}

export interface DateFileFacts {
  boundDays: number;
  /** The milestone as the proof names it: a field element, not a name. */
  milestoneRef: string;
  /** The signer's organisation id. */
  org: string;
  /** Epoch ms of the plan's day (the leaf's source time, which the head covers). */
  planDay: number;
  headSize: number;
  /** Id of the verification key the date was checked against: which circuit, so which statement, the date makes. */
  circuitId: string;
  /** `receipt` is true when the file held the service's own reply and it agrees with the record (its signature is not checked). */
  anchor?: { service: string; ref: string; anchoredAt: string; receipt?: true };
  sub?: { boundDays: number; org: string };
}

export interface DateFileVerdict {
  /** True when no check failed. A skipped check is not a pass and not a failure. */
  ok: boolean;
  checks: CheckResult[];
  facts?: DateFileFacts;
}

const SIG = { commitment: 0, milestoneRef: 1, boundDays: 3 } as const;

/** A check's outcome: `true`, or the reason it failed. */
type Outcome = true | string;
const result = (id: CheckId, of: 'date' | 'sub', o: Outcome): CheckResult =>
  o === true ? { id, of, status: 'pass' } : { id, of, status: 'fail', reason: o };

/** Runs one check; whatever it throws is a failure with a fixed reason, never a crash and never file content. */
async function run(id: CheckId, of: 'date' | 'sub', f: () => Outcome | Promise<Outcome>): Promise<CheckResult> {
  try {
    return result(id, of, await f());
  } catch {
    return { id, of, status: 'fail', reason: 'error' };
  }
}

/** The checks one proof stands on. The head signature runs through `checkHead` with no pin (first contact), the same rule as P-10. */
async function checkProof(p: DateProof, signKey: string, prims: DateFilePrims, of: 'date' | 'sub'): Promise<CheckResult[]> {
  const sigOk = (h: Head): boolean => prims.headSigOk(signKey, h);
  return [
    await run('key', of, () => prims.orgOf(signKey) === p.head.org || 'key-is-not-the-owner'),
    await run('signature', of, () => {
      const c = checkHead(undefined, p.head, undefined, sigOk, prims.hashNode);
      return c.ok ? true : c.reason;
    }),
    await run('inclusion', of, () => {
      // The head's signature is its own check above; here only that the leaf is in the log the head covers.
      const c = checkLeafDisclosure(
        { v: 1, head: p.head, leaf: p.leaf, inclusion: p.snapshotLeaf },
        { leafHash: prims.leafHash, hashNode: prims.hashNode, headTrusted: () => true },
      );
      return c.ok ? true : c.reason;
    }),
    await run('commitment', of, () => {
      if (p.leaf.type !== 'snapshot.schedule') return 'not-a-snapshot';
      return (p.leaf.digest === p.commitment && p.publicSignals[SIG.commitment] === p.commitment) || 'not-the-committed-plan';
    }),
    await run('step', of, () => {
      const days = Number(p.publicSignals[SIG.boundDays]);
      if (!(LADDER_DAYS as readonly number[]).includes(days)) return 'not-a-ladder-step';
      return days === p.boundDays || 'differs-from-the-proof';
    }),
    await run('circuit', of, () => prims.circuitIds.includes(p.circuitId) || 'unknown-circuit'),
    await run('proof', of, async () => (await prims.verifyProof(p.publicSignals, p.proof, p.circuitId)) || 'does-not-verify'),
  ];
}

/** Every check that can be made with the file alone, plus history when a head is held. `ok` is false if any check fails. */
export async function verifyDateFile(
  file: DateFile,
  prims: DateFilePrims,
  options: DateFileOptions = {},
): Promise<DateFileVerdict> {
  const { proof: p, signKey, upstream, anchor, anchorReceipt } = file;
  const checks = await checkProof(p, signKey, prims, 'date');

  const { pinned } = options;
  checks.push(
    pinned === undefined
      ? { id: 'history', of: 'date', status: 'skipped' }
      : await run('history', 'date', () => {
          const c = checkHead(pinned, p.head, p.consistency, (h) => prims.headSigOk(signKey, h), prims.hashNode);
          return c.ok ? true : c.reason;
        }),
  );

  let anchored: NonNullable<DateFileFacts['anchor']> | undefined;
  if (anchor === undefined) checks.push({ id: 'anchor', of: 'date', status: 'skipped' });
  else {
    checks.push(
      await run('anchor', 'date', () => {
        const c = checkAnchor(anchor, p.head, prims.sha256Hex, anchorReceipt);
        if (!c.ok) return c.reason;
        anchored = { service: c.service, ref: c.ref, anchoredAt: c.anchoredAt, ...(c.receipt === true ? { receipt: true as const } : {}) };
        return true;
      }),
    );
  }

  if (upstream !== undefined) {
    checks.push(...(await checkProof(upstream.proof, upstream.signKey, prims, 'sub')));
    checks.push(
      await run('chain', 'sub', () => {
        if (upstream.proof.head.org === p.head.org) return 'same-organisation';
        return boundCoversUpstream(p.boundDays, upstream.proof.boundDays) ? true : 'later-than-own';
      }),
    );
  }

  const ok = checks.every((c) => c.status !== 'fail');
  if (!ok) return { ok, checks };
  const facts: DateFileFacts = {
    boundDays: p.boundDays,
    milestoneRef: p.publicSignals[SIG.milestoneRef] ?? '',
    org: p.head.org,
    planDay: p.leaf.sourceAt,
    headSize: p.head.size,
    circuitId: p.circuitId,
    ...(anchored === undefined ? {} : { anchor: anchored }),
    ...(upstream === undefined ? {} : { sub: { boundDays: upstream.proof.boundDays, org: upstream.proof.head.org } }),
  };
  return { ok, checks, facts };
}

/** The same, from the text of a file. Text that is not a file is one failed `file` check. */
export async function verifyDateFileText(
  text: string,
  prims: DateFilePrims,
  options: DateFileOptions = {},
): Promise<DateFileVerdict> {
  const file = parseDateFileText(text);
  if (file === undefined) return { ok: false, checks: [{ id: 'file', of: 'date', status: 'fail', reason: 'not-a-date-file' }] };
  return verifyDateFile(file, prims, options);
}
