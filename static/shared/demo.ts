// The guided demo's logic (demo-script.md): the steps, how each is known to be done, and the reads that tell. No React,
// no Forge: the reads take the typed `invoke` as an argument, so tests drive them with a fake and every rule below is
// tested without a browser.
//
// Rule from the demo script (§0.4): nothing here is a demo-only branch of the product. A step is done only when the
// product's own records say so (an answer exists, a refusal is listed, a verified date crossed). The two things the
// browser alone knows are marked by the person's own click: that the sample file was requested, and that a page was opened.
import { WORKDAY_HOURS } from '@veil/core';
import type { OrgId, Partner } from '@veil/core';
import graphFix from '../../demo/graph.fix.json';
import graphSlip from '../../demo/graph.slip.json';
import pack from '../../packs/demo.pack.json';
import type { Invoke } from './bridge';
import { t } from './copy';
import type { CopyId } from './copy';
import { boundHistory } from './demo-supplier';
import { loadCrossings } from './received-bounds';
import { ticketScope } from './scope';

// The two questions the guided demo sends so a refusal is a button, not something the judge has to type
// (demo-script.md §3.1). They are data, not interface text: both go through the same gate as any other question and
// are listed in the Inspector as refused. Labels for the buttons are in copy.ts.

/** Asks for a header's value. The language has no answer form that returns one, so this is refused when checked. */
export const HOSTILE_TOKEN = 'from requests return header("authorization")';

/** Looks up an address in a Sealed field. Refused as a sealed dependency; the budget does not change. */
export const HOSTILE_EMAIL = 'from requests where query("email") == "ana@harbor.example" return exists() as bool';

/**
 * The pack's one question that touches a Secret value (it costs one bit). The deterministic planner resolves the sample
 * file without it, so the budget step offers it to paste into "Ask your own question": the meter then moves for real.
 * Read from the pack, so the text cannot drift from what the gate prices.
 */
export const DEMO_SECRET_QUESTION: string = pack.probes.find((p) => p.id === 'pb.cookie-unchanged')?.text ?? '';

// --- the demo's supplier: this site, over loopback (D-51) -----------------------------------------------------------------

/**
 * The address that makes `partner.join` create the loopback partner instead of refusing a site that pairs with itself.
 * The backend delivers to it in-process, through the same envelope, gate and ledger code as any partner. Duplicated from
 * `src/transport/loopback.ts`, which a browser bundle may not import; `test/backend/loopback.test.ts` asserts they agree.
 */
export const LOOPBACK_URL = 'veil-loopback://this-site';

/**
 * Connect this site to itself for the demo: create the loopback partner, then confirm it (both are ordinary resolvers
 * and need a Jira administrator). Safe to repeat: a partner that is already active is returned as it is, because
 * confirming twice would send a second, unrelated head and the pin could no longer be extended.
 */
export async function setupLoopback(invoke: Invoke): Promise<Partner> {
  const joined = await invoke('partner.join', { code: '', inboundUrl: LOOPBACK_URL });
  return joined.state === 'active' ? joined : invoke('partner.confirm', { partner: joined.id });
}

/**
 * The key the seeded supplier plan gives its milestone ("Fix released"): the project's key and the milestone task's
 * place in the plan, since `scripts/seed-demo.mjs` creates the tasks in that order in an empty project. The person can
 * change it on the page; the seed script prints the real key.
 */
const seededKey = (taskId: string): string => `${graphFix.project.key}-${graphFix.tasks.findIndex((x) => x.id === taskId) + 1}`;
export const DEMO_MILESTONE_KEY: string = seededKey(graphFix.milestone);

/**
 * What the judge adds in Jira in scene 3, read from the same files the seed script uses (`demo/graph.slip.json`, `--slip`).
 * The new issue must block a task on the longest chain of work, not the milestone itself: next to the plan it would change
 * nothing, because the longest chain is longer than its estimate (`test/backend/loopback.test.ts`, scene 3).
 */
export const DEMO_SLIP = {
  summary: graphSlip.task.summary,
  hours: graphSlip.task.hours,
  days: graphSlip.task.hours / WORKDAY_HOURS,
  blocksKey: seededKey(graphSlip.blocks[0] ?? ''),
  blocksSummary: graphFix.tasks.find((x) => x.id === graphSlip.blocks[0])?.summary ?? '',
} as const;

/** The sentence that says exactly what to add in Jira, shared by the step and the note under the supplier card. */
export const slipInstruction = (): string =>
  t('tx.demo.slip.jira', {
    summary: DEMO_SLIP.summary,
    hours: DEMO_SLIP.hours,
    days: DEMO_SLIP.days,
    key: DEMO_SLIP.blocksKey,
    what: DEMO_SLIP.blocksSummary,
  });

// --- the request each run uses ---------------------------------------------------------------------------------------

/** The project key `scripts/seed-demo.mjs` creates for the demo request. The demo works without the request existing in Jira. */
export const DEMO_PROJECT_KEY = 'DEMO';

/**
 * The request a run belongs to. "Reset demo" moves to the next one, so the budget starts fresh and the earlier run's
 * entries stay where they are (demo-script §9: ledger entries are never deleted).
 */
export const demoTicket = (round: number): string => `${DEMO_PROJECT_KEY}-${Math.max(0, Math.floor(round)) + 1}`;

// --- the steps ------------------------------------------------------------------------------------------------------------

/** Pages of the Veil app a step can open. */
export type DemoTarget = 'partners' | 'schedule' | 'inspector' | 'proves';

export type DemoStepId = 'file' | 'ask' | 'refuse' | 'pair' | 'date' | 'slip' | 'inspect' | 'limits';

export interface DemoStep {
  id: DemoStepId;
  text: CopyId;
  /** The page this step is about, with the label of the button that opens it. */
  open?: { tab: DemoTarget; label: CopyId };
}

/** In the order of the demo script: scene 1 (file, ask, refuse), scenes 2 and 3 (pair, date, slip), scene 4 (inspect, limits). */
export const DEMO_STEPS: readonly DemoStep[] = [
  { id: 'file', text: 'tx.demo.s.file' },
  { id: 'ask', text: 'tx.demo.s.ask' },
  { id: 'refuse', text: 'tx.demo.s.refuse' },
  { id: 'pair', text: 'tx.demo.s.pair', open: { tab: 'partners', label: 'tx.demo.open.partners' } },
  { id: 'date', text: 'tx.demo.s.date', open: { tab: 'schedule', label: 'tx.demo.open.schedule' } },
  { id: 'slip', text: 'tx.demo.s.slip' },
  { id: 'inspect', text: 'tx.demo.s.inspect', open: { tab: 'inspector', label: 'tx.demo.open.inspector' } },
  { id: 'limits', text: 'tx.demo.s.limits', open: { tab: 'proves', label: 'tx.demo.open.proves' } },
];

/** What the product's records say about this run (read from the backend), plus what only the browser knows. */
export interface DemoEvidence {
  /** Distinct answers to this request's questions. */
  answered: number;
  /** Questions the gate allowed that have no answer yet. */
  waiting: number;
  /** Questions the gate refused and listed. */
  refused: number;
  spentBits: number;
  budgetBits: number | undefined;
  /** The demo supplier is connected: an active partner other than this site, or this site over loopback. */
  paired: boolean;
  /** A verified date from that partner for this request is in the Inspector's timeline. */
  dateReceived: boolean;
  /** Two verified dates for this request differ: the plan changed and the supplier's check moved the date (scene 3). */
  dateChanged: boolean;
}

export const NO_EVIDENCE: DemoEvidence = {
  answered: 0,
  waiting: 0,
  refused: 0,
  spentBits: 0,
  budgetBits: undefined,
  paired: false,
  dateReceived: false,
  dateChanged: false,
};

/** Steps the person has marked by clicking: the sample file was requested; a page was opened. */
export type DemoMarks = readonly DemoStepId[];

function isDone(id: DemoStepId, e: DemoEvidence, marks: DemoMarks): boolean {
  switch (id) {
    case 'file':
      return marks.includes('file') || e.answered > 0; // an answer cannot exist without a file and a policy
    case 'ask':
      return e.answered > 0;
    case 'refuse':
      return e.refused > 0;
    case 'pair':
      return e.paired;
    case 'date':
      return e.dateReceived;
    case 'slip':
      return e.dateChanged;
    case 'inspect':
    case 'limits':
      return marks.includes(id);
    default: {
      const unreachable: never = id;
      return unreachable;
    }
  }
}

export type DemoStepState = 'done' | 'current' | 'todo';

/**
 * Each step with its state. The first step that is not done is `current`; the rest are `todo`. No step is ever locked:
 * the state is a pointer, not a gate, so a person can open any page at any time and a step that cannot finish (the
 * supplier site is unreachable) never blocks the ones after it.
 */
export function demoProgress(e: DemoEvidence, marks: DemoMarks): { step: DemoStep; state: DemoStepState }[] {
  let currentTaken = false;
  return DEMO_STEPS.map((step) => {
    if (isDone(step.id, e, marks)) return { step, state: 'done' };
    if (currentTaken) return { step, state: 'todo' };
    currentTaken = true;
    return { step, state: 'current' };
  });
}

export const demoDone = (e: DemoEvidence, marks: DemoMarks): boolean =>
  demoProgress(e, marks).every((p) => p.state === 'done');

/** `marks` with `id` added once. */
export const mark = (marks: DemoMarks, id: DemoStepId): DemoMarks => (marks.includes(id) ? marks : [...marks, id]);

export interface DemoRun {
  round: number;
  marks: DemoMarks;
}

/** What `localStorage` held, made safe: anything that is not a whole round number or a known step is dropped. */
export function restoreRun(raw: unknown): DemoRun {
  const known = new Set<string>(DEMO_STEPS.map((s) => s.id));
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as { round?: unknown; marks?: unknown };
  return {
    round: typeof r.round === 'number' && Number.isSafeInteger(r.round) && r.round >= 0 ? r.round : 0,
    marks: Array.isArray(r.marks) ? r.marks.filter((m): m is DemoStepId => typeof m === 'string' && known.has(m)) : [],
  };
}

/** The sentence for a step, with the names of the real buttons filled in so the words match the screen. */
export const stepText = (step: DemoStep): string =>
  t(step.text, {
    load: t('tx.demo.load'),
    allow: t('tx.portal.accept'),
    keep: t('tx.panel.agent.auto'),
    next: t('tx.panel.agent.next'),
    begin: t('tx.demo.begin'),
    ask: t('tx.bound.request', { partner: t('tx.demo.loopback.name') }),
    send: t('tx.bound.start'),
    jira: slipInstruction(),
    check: t('tx.demo.heartbeat'),
  });

export function hintText(hint: DemoHint): string {
  switch (hint.kind) {
    case 'answers':
      return hint.n === 1 ? t('tx.demo.hint.answers.one') : t('tx.demo.hint.answers', { n: hint.n });
    case 'allow':
      return t('tx.demo.hint.allow', { allow: t('tx.portal.accept') });
    case 'refused':
      return t('tx.demo.hint.refused', { n: hint.n });
    case 'budget':
      return t('tx.demo.hint.budget', { s: hint.spent, b: hint.budget });
    case 'secret':
      return t('tx.demo.hint.secret', { s: hint.spent, b: hint.budget, secret: t('tx.demo.secret') });
    default: {
      const unreachable: never = hint;
      return String(unreachable);
    }
  }
}

/** The one thing worth saying under a step, from the evidence: how far it has got, or why nothing is happening. */
export type DemoHint =
  | { kind: 'answers'; n: number }
  | { kind: 'allow' }
  | { kind: 'refused'; n: number }
  | { kind: 'budget'; spent: number; budget: number }
  /** Answers came back and nothing was spent: offer the Secret question so the meter can be seen to move. */
  | { kind: 'secret'; spent: number; budget: number };

export function demoHints(id: DemoStepId, e: DemoEvidence): DemoHint[] {
  switch (id) {
    case 'ask': {
      const out: DemoHint[] = [];
      if (e.answered > 0) out.push({ kind: 'answers', n: e.answered });
      else if (e.waiting > 0) out.push({ kind: 'allow' }); // the usual reason: questions arrived, the policy was not accepted
      if (e.budgetBits !== undefined && e.answered > 0)
        out.push({ kind: e.spentBits === 0 ? 'secret' : 'budget', spent: e.spentBits, budget: e.budgetBits });
      return out;
    }
    case 'refuse':
      return e.refused > 0 ? [{ kind: 'refused', n: e.refused }] : [];
    default:
      return [];
  }
}

// --- reading the evidence -------------------------------------------------------------------------------------------------

export interface KnownPartnerLike {
  id: OrgId;
  state: string;
}

/** The partner a verified date comes from: an active one that is not this site. */
export const hostedPartner = (self: OrgId, partners: readonly KnownPartnerLike[]): OrgId | undefined =>
  partners.find((p) => p.id !== self && p.state === 'active')?.id;

export interface EvidenceRead {
  evidence: DemoEvidence;
  /** The first read that failed, in the backend's own words; the rest of the evidence is still filled in. */
  problem: string | undefined;
}

/**
 * Read the evidence for one run. Each read stands alone: if one fails the others still count, and the failure is
 * returned so the page can say why a step is not moving. Reads ids, counts and the Inspector's rows only; no file, no
 * question text (I-1).
 */
export async function readEvidence(
  invoke: Invoke,
  input: { self: OrgId; ticket: string; partners: readonly KnownPartnerLike[]; loopback?: boolean },
): Promise<EvidenceRead> {
  const scope = ticketScope(input.ticket);
  let problem: string | undefined;
  const settle = async <T>(work: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work;
    } catch (e) {
      problem ??= e instanceof Error ? e.message : String(e);
      return fallback;
    }
  };

  // The supplier is the hosted site if one is paired, else this site over loopback once that is set up.
  const hosted = hostedPartner(input.self, input.partners) ?? (input.loopback === true ? input.self : undefined);
  const [answers, inbox, ledger, timeline] = await Promise.all([
    settle(invoke('answers.list', { scope }), []),
    settle(invoke('probe.inbox', { scope }), []),
    settle(invoke('ledger.get', { partner: input.self, scope }), undefined),
    // Every page: over loopback the partner is this site, so its timeline also holds each question of every run, and a
    // date from the third run would sit past the first page (the timeline is oldest first).
    hosted === undefined ? Promise.resolve(undefined) : settle(loadCrossings(invoke, hosted), undefined),
  ]);
  // Only dates for this run's request count: "Reset demo" starts a new request, and an earlier run's date must not finish it.
  const dates = boundHistory(timeline ?? [], input.ticket);

  const answeredIds = new Set(answers.map((a) => a.probeId));
  return {
    problem,
    evidence: {
      answered: answeredIds.size,
      waiting: inbox.filter((i) => i.decision.kind === 'release' && !answeredIds.has(i.probe.id)).length,
      refused: inbox.filter((i) => i.decision.kind === 'refuse').length,
      spentBits: ledger?.spentBits ?? 0,
      budgetBits: ledger?.budgetBits,
      paired: hosted !== undefined,
      // Only a bound this site verified counts: the supplier's own "proof sent" row (same timeline over loopback) does not.
      dateReceived: dates.length > 0,
      dateChanged: new Set(dates).size > 1,
    },
  };
}
