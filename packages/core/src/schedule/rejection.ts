// Why this site refused a verified date (a bound proof) that another company sent (D-138, B-52). A closed list: the reason
// on an Inspector row is always one of these, never a string that came from the sender. They are exactly the reasons
// `src/resolvers/proof.ts` can give, and its checks are typed with them, so a new reason cannot be added there without being
// added here. Types only: nothing here runs.
import type { DisclosureRejection } from '../log/disclosure';
import type { HeadRejection } from '../log/head';
import type { CompletionRejection } from './completion';

/** The cheap checks on a proof's contents (technical-doc §5.11, D-34 steps 3 to 6). */
export type ProofCheapRejection =
  | 'inclusion-mismatch'
  | 'leaf-not-in-log'
  | 'leaf-is-not-the-commitment'
  | 'commitment-mismatch'
  | 'snapshot-older-than-request'
  | 'snapshot-too-old'
  | 'wrong-milestone'
  | 'bound-not-on-ladder';

/** The check of the proof itself, against this site's own verification key (D-34 step 7). */
export type ProofGrothRejection = 'no-verification-key' | 'unknown-circuit' | 'proof-does-not-verify';

export type ProofRejection =
  // The handler's own refusals, before any check of the contents.
  | 'malformed'
  | 'partner-flagged'
  | 'not-requested'
  | 'already-answered'
  | 'too-soon'
  // The sender's history fingerprint (head): whose it is, then pinning it (technical-doc §5.8).
  | 'wrong-log'
  | `head-${HeadRejection | 'unknown-partner' | 'flagged'}`
  | ProofCheapRejection
  | ProofGrothRejection
  // Two hops: the sub-supplier's date inside the sender's.
  | 'upstream-key-mismatch'
  | 'upstream-is-sender'
  | 'upstream-bad-signature'
  | 'upstream-later-than-own'
  | `upstream-${ProofCheapRejection | ProofGrothRejection}`;

// ---- Task notice-rejected-rows (owner decision 2026-12-18): the same record for the two other notices that ride the `proof`
// envelope. Each list is exactly the reasons its handler can give and nothing else (`src/resolvers/completion.ts`,
// `src/resolvers/closure.ts` type their refusals with them), so a new reason cannot be added there without being added here.
// Types only: nothing here runs. ----

/** The sender's history fingerprint (head): whose it is, then pinning it (technical-doc §5.8). */
type HeadCode = `head-${HeadRejection | 'unknown-partner' | 'flagged'}`;

/** The event the notice names, checked against the head this site pinned for the sender (`checkDisclosureAgainstPin`). */
export type PinnedLeafRejection = DisclosureRejection | 'unknown-partner' | 'flagged' | 'no-pin';

/** Why this site refused a completion notice (`handleCompletion`). */
export type CompletionNoticeRejection =
  // The handler's own refusals, before any check of the contents.
  | 'malformed'
  | 'partner-flagged'
  | 'not-answered'
  | 'already-held'
  | 'wrong-log'
  | 'bad-head-time'
  | HeadCode
  | PinnedLeafRejection
  // The leaf and its day (`checkCompletionLeaf`).
  | CompletionRejection;

/** Why this site refused a notice that the other company closed an exchange (`receiveClosure`). */
export type ClosureNoticeRejection =
  | 'malformed'
  | 'partner-not-active'
  | 'partner-flagged'
  | 'not-an-exchange'
  | HeadCode
  | PinnedLeafRejection
  | 'wrong-closing-record';
