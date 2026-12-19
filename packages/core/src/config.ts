// Every tunable number, transcribed from docs/config-thresholds.md. Never write a literal that duplicates one.
// A value changes in config-thresholds.md first (with its reason in §10), then here (constraints §1).
// Trailing comments: `§n` is the section of config-thresholds.md; the letter is its Kind column:
// G guarantee, C circuit, P performance, U usability, K cost.
import type { BoundCircuit } from './types/schedule';

// §1 Probe language limits
export const MAX_PROBE_CHARS = 2_000; // §1 U
export const MAX_BUCKETS = 8; // §1 G
export const MAX_GROUPS = 8; // §1 G. Counts the implicit "other" group, so at most 7 are listed.
export const MAX_IN_LIST = 16; // §1 U
export const MAX_WITHIN_MS = 60_000; // §1 P
export const MAX_PREDICATE_DEPTH = 6; // §1 P

// §2 Gate and ledger
export const DEFAULT_TICKET_BUDGET_BITS = 16; // §2 G
export const MAX_TICKET_BUDGET_BITS = 64; // §2 G
export const SEALED_BUDGET_BITS = 0; // §2 G. Safe range: 0 only.
export const COST_EXISTS_BITS = 1; // §2 G. Safe range: 1 only.
export const COST_SAME_BITS = 1; // §2 G. Safe range: 1 only.
export const COST_PUBLIC_BITS = 0; // §2 G. Safe range: 0 only.
export const DEFAULT_RELATIONSHIP_BUDGET_BITS = 64; // §2 G
export const MAX_PENDING_PROBES = 32; // §2 U
export const PROBE_RATE_PER_MIN = 30; // §2 U

// §3 Release timing
export const TICK_MS = 2_000; // §3 G
export const MAX_ANSWERS_PER_TICK = 4; // §3 G
export const EVAL_TIMEOUT_MS = 1_500; // §3 P. Must stay below TICK_MS (asserted below).

// §4 Witness log
export const LEAF_SALT_BITS = 128; // §4 G
export const NODE_CACHE_EVERY_LEVELS = 8; // §4 P
export const HEAD_EVERY_LEAVES = 1; // §4 P
export const HEAD_MAX_AGE_MS = 3_600_000; // §4 U
export const RECONCILE_EVERY_MS = 3_600_000; // §4 P
export const STRING_FIELD_TRUNC_BITS = 248; // §4 C. Safe range: 248 only.
export const PROCESS_PROOF_MAX_LEAVES = 128; // §4 U. P2: events one process or absence proof may open in full.

// §5 Schedule bound
export const MAX_TASKS = 64; // §5 C, P
export const MAX_EDGES = 128; // §5 C, P
export const DURATION_BITS = 16; // §5 C
// §5 G. Working days; strictly increasing. config-thresholds lists a tenth rung, "beyond", with no numeric
// value: it is not in this array. COST_BOUND_BITS counts it (10 rungs = 4 bits).
// DOC-GAP: the numeric value of the "beyond" rung (BoundProof.boundDays is a number; technical-doc §5.9).
export const LADDER_DAYS = [3, 5, 7, 10, 14, 21, 28, 42, 56] as const;
export const COST_BOUND_BITS = 4; // §5 G. ceil(log2(rungs)).
// §5 G. One disclosed log event (P1, D-65): ceil(log2(8 leaf types)), the only bounded field of a leaf. The same for every
// event, so the charge never depends on what the event says (I-2). It is a rate limit on how many events may be shown, not
// a bound on what one says: the subject, time and source id are named to the owner before they are sent.
export const COST_DISCLOSURE_BITS = 3;
export const DEFAULT_TASK_DAYS = 3; // §5 U
export const MAX_TASK_DAYS = 365; // §5 C. technical-doc §3.6: a task's durationDays is an integer 0..365. The what-if ladder (P2) clamps to it.
// Browser polling (docs/config-thresholds.md, "Polling"). Added 2026-12-18 after the development app used up the free
// monthly Forge key-value allowance: frames left open polled resolvers every 2 to 5 seconds for hours.
/** A poll whose answer did not change waits twice as long next time, up to this. */
export const POLL_BACKOFF_MAX_MS = 60_000;
/** With no pointer or key input in the frame for this long, polling pauses until the next input or the page is shown. */
export const POLL_IDLE_PAUSE_MS = 600_000;
export const HEARTBEAT_MS = 86_400_000; // §5 G
export const HEARTBEAT_HOUR_UTC = 3; // §5 U
// §5 U. Security follow-up RV-10: the least time, on the receiving site's own clock, between two accepted proofs for one open request.
export const MIN_PROOF_GAP_MS = 30_000;
export const WORKDAY_HOURS = 8; // §5 U
export const BIG = 131_072; // §5 C. 2^17. Must exceed the largest representable sum (asserted below).
// §5 G. P2 evidence-backed completion (docs/plans/p2-evidence-completion.md §5). A completion notice may name one UTC day
// out of the COMPLETION_WINDOW_DAYS days that start on the day of the plan; with "no notice" that is 128 outputs, so the
// charge is 7 bits (2^7 = 128, asserted below). The window reaches past the top rung (56 working days = 80 calendar days).
export const COMPLETION_WINDOW_DAYS = 127; // §5 G
export const COST_COMPLETION_BITS = 7; // §5 G. ceil(log2(COMPLETION_WINDOW_DAYS + 1)).

// §6 Transport and pairing
export const MAX_ENVELOPE_BYTES = 65_536; // §6 P
export const PAIRING_CODE_TTL_MS = 600_000; // §6 G
export const PAIRING_CODE_CHARS = 12; // §6 G
export const FINGERPRINT_CHARS = 16; // §6 G. Hex, shown in 4 groups.
export const PARTNER_NAME_MAX_CHARS = 40; // §6 U. Longest display name an administrator may give a paired site (a label, never an identity).
export const IDEMPOTENCY_TTL_MS = 604_800_000; // §6 P
// §6 U. "30,000, doubling to 3,600,000": one named constant, so the object shape is the only addition.
export const OUTBOX_RETRY_MS = { initial: 30_000, factor: 2, max: 3_600_000 } as const;
export const INBOUND_RATE_PER_MIN = 120; // §6 P

// §7 Agent and model providers
export const AGENT_MAX_PROBES = 20; // §7 U
export const AGENT_MIN_SEPARATION = 1; // §7 U
export const AGENT_FREE_COST_FLOOR = 0.25; // §7 U
export const MODEL_TIMEOUT_MS = 12_000; // §7 P
export const MODEL_MAX_INPUT_CHARS = 12_000; // §7 K
export const MODEL_MAX_OUTPUT_TOKENS = 600; // §7 K
export const CLAUDE_DAILY_CAP_USD = 2; // §7 K
export const NEBIUS_DAILY_CAP_USD = 2; // §7 K
export const META_DAILY_CAP_USD = 1; // §7 K
export const MODEL_DRAFTS_PER_TURN = 2; // §7 K
// §7 U. Security follow-up RV-08: questions an outside agent may send through the partner query tools per site per hour.
export const MCP_SENDS_PER_HOUR = 20;

// §8 User interface
export const MAX_FILE_BYTES = 52_428_800; // §8 P. 50 MB.
export const PARSE_CHUNK_ROWS = 2_000; // §8 P
export const INSPECTOR_PAGE_SIZE = 50; // §8 U
// §8 U. Security follow-up RV-07: pages (of INSPECTOR_PAGE_SIZE rows) a screen or tool reads to list verified dates; past it, it says so.
export const INSPECTOR_READ_MAX_PAGES = 100;
export const BUDGET_WARN_FRACTION = 0.75; // §8 U
export const REFUSAL_EXPLAIN_CHARS = 160; // §8 U

// §8.1 Synthetic twin (p2-synthetic-twin). Sizes of a made-up file built from the schema and a seed. No guarantee rests on
// them: the twin never takes a number from a real file, so none of these is a leak control.
export const TWIN_RECORDS = 200; // §8.1 U
export const TWIN_MAX_RECORDS = 500; // §8.1 P
export const TWIN_MAX_GAP_MS = 3_000; // §8.1 U
export const TWIN_VALUE_SPAN = 5_000; // §8.1 U
export const TWIN_OPAQUE_VALUES = 4; // §8.1 U
export const TWIN_PRESENT_PERCENT = 60; // §8.1 U
// §8a Licence gating (P2 Marketplace billing; docs/plans/p2-marketplace-billing.md). A switch, typed `boolean` so code
// that reads it is not narrowed to a dead branch. Off: every feature is allowed in every licence state, as before.
// It moves together with `app.licensing.enabled` in manifest.yml; test/backend/licence.test.ts fails if only one moves.
export const LICENCE_GATING_ENABLED: boolean = false; // §8a U
// §8.2 Agent Gate (P2): reading a company's own tracker into the data owner's browser. Added 2026-12-18.
export const TRACKER_MAX_RECORDS = 5_000; // §8.2 P. Issues or pages read into one snapshot; more are not read.
export const TRACKER_PAGE_SIZE = 100; // §8.2 P. Records asked for per request.
// §8.2 G. Upper bounds in days of the first four age buckets (week, month, quarter, year); older is the fifth.
export const TRACKER_AGE_DAYS = [7, 30, 91, 365] as const;

// §10 English to a question through a model (P1 item 11, the model route; added 2026-12-18). Only bounds what is said to a model.
export const CLAIM_ENGLISH_MAX_CHARS = 400; // §10 K. Characters of the person's sentence a model is given; the rest is cut.

// §8.3 Support-desk exports (P2 other support desks): a ticket export dropped into the file portal. Added 2026-12-18.
export const DESK_MAX_RECORDS = 50_000; // §8.3 P. Tickets read from one export file; a file with more is refused, never cut.

// §8.3 Public anchoring (roadmap §2.2 #10; RFC 3161 time stamps from one public service). Added 2026-12-18. One named host; the
// manifest names the same host (permissions.external.fetch.backend), and test/backend/anchor-egress.test.ts fails if they differ.
export const ANCHOR_SERVICE = 'freetsa.org'; // §8.3 K. The `service` of every anchor record this site makes.
export const ANCHOR_URL = 'https://freetsa.org/tsr'; // §8.3 K. One POST of a 59-byte time-stamp request (a SHA-256 digest) per head.
export const ANCHOR_TIMEOUT_MS = 8_000; // §8.3 P. Per request; the service is best effort and a slow one is skipped until the next beat.
export const ANCHOR_RECEIPT_MAX_BYTES = 16_384; // §8.3 P. A reply is about 4.6 KB with the service certificate (captured 2026-12-18); more than this is not read.
export const ANCHOR_PER_BEAT = 3; // §8.3 P. Heads stamped by one heartbeat: this site's own, then received dates' heads, newest first.
export const ANCHOR_SCAN = 20; // §8.3 P. Newest received dates a heartbeat looks at for a head that is not stamped yet.

// §9 startup assertions. A violated relation is a broken guarantee, so fail at load, not at run time.
if (EVAL_TIMEOUT_MS >= TICK_MS) {
  throw new Error('config: EVAL_TIMEOUT_MS must be below TICK_MS (config-thresholds §3)');
}
if (BIG <= 2 * (2 ** DURATION_BITS - 1)) {
  throw new Error('config: BIG must exceed the largest representable sum (config-thresholds §5, §9)');
}
if (2 ** COST_COMPLETION_BITS < COMPLETION_WINDOW_DAYS + 1) {
  throw new Error('config: COST_COMPLETION_BITS must cover COMPLETION_WINDOW_DAYS plus "no notice" (config-thresholds §5, §9)');
}

// §5a Staffing-aware bound (P1 item 3, task p1-staffed-circuit, 2026-12-18). circuits/schedule_bound_staffed.circom.
// Which schedule-bound circuit this build proves with. The backend commits the plan for it (`schedule.snapshot` says which),
// the browser plans and proves for it, and the staged proving files must be the same circuit (`npm run stage:prover`
// stages this one; test/backend/vkey.test.ts fails if they differ). Both circuits' proofs are verified whichever is set.
// Only one set of proving files fits the 100 MB `veil` resource, so this is a switch, not a choice per proof. Typed wide on
// purpose. Set to 'staffed' on 2026-12-18 (task p1-staffed-switch); the scripts read this line (scripts/circuits.mjs).
export const BOUND_CIRCUIT: BoundCircuit = 'staffed'; // §5a U. Owner decision: which statement a proof makes.
export const PERSON_BITS = 7; // §5a C. Person numbers 0..127 in the staffed circuit; 0 = nobody.
if (2 ** PERSON_BITS <= MAX_TASKS) {
  throw new Error('config: PERSON_BITS must hold one person per task (config-thresholds §5a)');
}

// §8.3 Support-desk XML and Excel exports (task desk-exports, 2026-12-18). What the XML reader refuses, so a hostile or damaged
// file cannot use the owner's memory or stack. Real exports nest four or five levels deep and hold about forty elements a ticket.
export const DESK_XML_MAX_DEPTH = 32; // §8.3 P. Element nesting read from one XML export; deeper is refused.
export const DESK_XML_MAX_ELEMENTS = 5_000_000; // §8.3 P. Elements read from one XML export (DESK_MAX_RECORDS tickets at about 100 each); more is refused.

// Frame context (task live-bugfix-1, 2026-12-18). The Forge bridge can answer `view.getContext()` before the request key is in it
// (seen once in three loads of a portal request, 2026-12-18), so a missing key is asked for again before the screen asks a person to type it.
export const FRAME_CONTEXT_ATTEMPTS = 6; // Polling. Times the frame's context is read before the key is asked of the person.
export const FRAME_CONTEXT_RETRY_MS = 300; // Polling. Wait between those reads: the person waits at most (attempts - 1) times this, 1.5 s.
// Live check 2, bug 3 (task fix-latency-withheld, 2026-12-18): AT-10 failed for an idle customer because a poll sitting in a
// backed-off wait ignored the person arriving. Someone arriving at a frame (the page shown, the frame focused, a pointer or
// key) now loads at once and restarts the backoff, unless the last load started less than this long ago (or the caller's
// own interval, if that is longer). Steady input then loads no faster than this; a frame nobody touches polls as before.
export const POLL_WAKE_AFTER_MS = 10_000;
