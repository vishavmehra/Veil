// Partner query tools (roadmap §2.2 item 9; manifest module `rovo:mcp`, Preview). Four typed tools an outside AI agent
// can reach through Atlassian's MCP endpoint. They are thin, like `actions.ts`: each calls the code a panel call runs
// (`callResolver`, the same table the issue panel uses), so a probe sent here is verified, typed, priced and charged by
// the data owner's gate exactly as a probe typed by a person, and writes the same crossing (I-2, I-3, P-14).
//
// What a tool can say is a short allowlist, built field by field: probe text, typed answer values, ids, bit counts and
// ladder steps. No tool reads a file or a record (they are not in this process), and none returns a stored object
// whole, so a field added to a record later does not reach an outside model by accident (I-1, I-6).
//
// Who may use a tool (security follow-up RV-08, RV-09). A tool call has no issue panel, so the ticket a tool names is checked the
// way a panel's own rule works: the person must be able to open that issue, which is one Jira read as that person (`asUser`,
// never `asApp`, which is blocked for MCP calls). It answers the same way for "not there" and "not allowed", and fails closed
// when Jira cannot be asked. `veil-draft-probe-check` reads nothing and needs no ticket. `veil-send-probe` is also limited to
// MCP_SENDS_PER_HOUR questions per site per hour, since a prompt-injected agent would otherwise spend a ticket's budget.
//
// VERIFY IN FORGE (U-09): that `asUser().requestJira` works inside a `rovo:mcp` action function (docs say an MCP call may need
// the person's consent). If it does not, every tool that names a ticket refuses, which is the safe failure; the fix is then a
// consent entry in the manifest, not removing the check.
//
// VERIFY IN FORGE (U-09, `rovo:mcp`): docs read 2026-12-17 say an action function gets `(payload, context)`, with the
// declared inputs in `payload` and the invoking user's `accountId` in `context`. Seen only in documentation:
// https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/ and
// https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
import {
  MCP_SENDS_PER_HOUR,
  ProbeError,
  SCHEMAS,
  parseProbe,
  releaseRule,
  typeProbe,
  ulid,
  type Label,
  type Partner,
  type Probe,
  type RefusalRule,
  type Schema,
} from '@veil/core';
import type { CallContext, Deps } from '../deps';
import { callResolver } from '../resolvers';
import { K, isOrg, isScope } from '../state/keys';
import { listPartners } from '../state/partners';
import { outProbesOfScope } from '../state/records';
import { TimelineTooLong, loadCrossings, receivedBounds } from '../../static/shared/received-bounds';
import type { Invoke } from '../../static/shared/bridge';
import { LOOPBACK_URL } from '../transport/loopback';
import {
  mcpAnswersNotes,
  mcpCheckNote,
  mcpDatesNotes,
  mcpDemoPartnerName,
  mcpNoDates,
  mcpSendCrossed,
  mcpSendNote,
  type PartnerChoice,
} from '../text';
import { loadPack, schemaIdOf } from './pack';

/** The declared inputs, untrusted: whatever the outside client sent. Every tool validates what it reads. */
export type McpPayload = Readonly<Record<string, unknown>>;
/**
 * The second argument of a Forge action function. Only the invoking user is read. Forge's function-arguments schema puts it in
 * `principal.accountId`: seen live 2026-12-19 from an outside MCP client, when reading only the top-level `accountId` that the
 * rovo-action page describes refused every call. Both are set by the platform, never by the caller's inputs.
 */
export interface McpContext {
  principal?: { accountId?: unknown } | null;
  accountId?: unknown;
}

export interface ToolFailure {
  ok: false;
  error: string;
}

/** A message written for the agent: input mistakes and the resolvers' own `probe: ...` style messages. Nothing else is echoed. */
const SAY = /^(mcp|probe|answers|inspector): /;
class ToolError extends Error {}
const bad = (why: string): never => {
  throw new ToolError(`mcp: ${why}`);
};

function failure(e: unknown): ToolFailure {
  if (e instanceof TimelineTooLong) return { ok: false, error: e.message }; // fixed copy with a row count, nothing the partner wrote
  return { ok: false, error: e instanceof Error && SAY.test(e.message) ? e.message : 'mcp: the tool could not complete' };
}

async function guarded<T extends object>(deps: Deps, tool: string, run: () => Promise<T>): Promise<T | ToolFailure> {
  try {
    return await run();
  } catch (e) {
    deps.log('mcp.tool_failed', { tool }); // the tool's name only: never the text, the scope or the user
    return failure(e);
  }
}

/** A tool that reads or writes this site's records needs a signed-in user on the call (never an input; docs: read it from `context`). */
function callerOf(context: McpContext | undefined): CallContext {
  const id = context?.principal?.accountId ?? context?.accountId;
  if (typeof id !== 'string' || id === '') return bad('this tool needs a signed-in user');
  return { accountId: id }; // no `extension`: a tool call has no panel, so there is no frame to bind a ticket to
}

const absent = (v: unknown): boolean => v === undefined || v === null || v === '';

/**
 * RV-09, RV-08: the signed-in person must be able to see the issue `key` names on this site. One read as that person; Jira
 * answers "not found" for an issue they may not browse, and the reply is the same words for both, so a hidden ticket is not
 * confirmed. A read that fails is refused too (fail closed).
 */
async function assertCanSee(deps: Deps, key: string): Promise<void> {
  const refusal = 'that ticket was not found, or you may not see it';
  const facts = await deps.platform.jira.getIssue(key, 'user').catch(() => 'unreadable' as const);
  if (facts === 'unreadable') {
    deps.log('mcp.ticket_unreadable', {}); // no key, no user: the tool name is all a log line carries
    return bad(refusal);
  }
  if (facts === undefined) return bad(refusal);
}

const keyOfScope = (scope: string): string => scope.slice('ticket:'.length);

/** `ACME-12` or `ticket:ACME-12` is the data owner's ticket. The shared relationship account is not a ticket. */
function scopeOf(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  const scope = /^[A-Za-z]/.test(s) && !s.startsWith('ticket:') ? `ticket:${s}` : s;
  return isScope(scope) && scope !== 'relationship' ? scope : bad('scope must be a ticket key such as ACME-12');
}

function schemaOf(v: unknown): Schema {
  const id = absent(v) ? schemaIdOf(loadPack()) : v;
  const schema = typeof id === 'string' && Object.hasOwn(SCHEMAS, id) ? SCHEMAS[id] : undefined;
  return schema ?? bad('unknown schema');
}

function textOf(v: unknown): string {
  return typeof v === 'string' && v.trim() !== '' ? v : bad('text must be the probe text');
}

const partnerIdOf = (v: unknown): string => (isOrg(v) ? v : bad('partner must be a 32-character partner id'));

/** The guided demo's supplier is this site itself over the loopback link (D-51): a partner on paper, not another company. */
const isDemo = (p: Partner): boolean => p.inboundUrl === LOOPBACK_URL;
/** What the agent is told a partner is called: this site's display name for it (D-243), else '' (the id says it). */
const nameOf = (p: Partner | undefined): string =>
  p === undefined ? '' : p.name !== '' ? p.name : isDemo(p) ? mcpDemoPartnerName() : '';
const labelOf = (all: readonly Partner[], id: string): string => {
  const name = nameOf(all.find((p) => p.id === id));
  return name === '' ? id : `${name} (${id})`;
};

interface PartnerPick {
  id: string;
  name: string;
  chosen: PartnerChoice;
}

/**
 * The partner a question goes to (D-249): the one named; else the only real partner, so the guided demo's supplier does
 * not make a site with one real partner look like it has two; else, when the demo's supplier is all there is, that. With
 * several real partners the agent is told which exist, by name and id, and asked to choose. Nothing is guessed.
 */
async function pickPartner(deps: Deps, v: unknown): Promise<PartnerPick> {
  const id = absent(v) ? undefined : partnerIdOf(v);
  const active = (await listPartners(deps)).filter((p) => p.state === 'active');
  if (id !== undefined) return { id, name: nameOf(active.find((p) => p.id === id)), chosen: 'named' };
  const real = active.filter((p) => !isDemo(p));
  const pool = real.length > 0 ? real : active;
  const only = pool.length === 1 ? pool[0] : undefined;
  if (only !== undefined) return { id: only.id, name: nameOf(only), chosen: real.length > 0 ? 'only-partner' : 'guided-demo' };
  return bad(
    active.length === 0
      ? 'no active partner is paired with this site'
      : `name one partner: ${pool.map((p) => labelOf(active, p.id)).join(', ')}`,
  );
}

/**
 * RV-08: takes one of the site's MCP_SENDS_PER_HOUR places for this hour, or refuses. The place is written first and the
 * places counted after, so two calls at once cannot both read "one left". The caller gives the place back when nothing was
 * sent (the question did not parse), so only questions that left count. Fixed hourly windows: a burst across the turn of the
 * hour can reach twice the limit. ponytail: sliding window if that ever matters; the receiver's own limits still apply.
 */
async function takeSendSlot(deps: Deps): Promise<() => Promise<void>> {
  const key = K.mcpSend(Math.floor(deps.now() / 3_600_000), ulid(deps.now(), deps.rand(10)));
  await deps.store.createIfAbsent(key, 1, { ttlSeconds: 7_200 });
  const giveBack = (): Promise<void> => deps.store.delete(key);
  if ((await deps.store.list(K.mcpSendPrefix(Math.floor(deps.now() / 3_600_000)))).length > MCP_SENDS_PER_HOUR) {
    await giveBack();
    deps.log('mcp.send_limited', {});
    return bad('too many questions from outside agents this hour; ask a person to send it from the Veil panel');
  }
  return giveBack;
}

type Verdict = { verdict: 'release'; costBits: number; label: Label } | { verdict: 'refuse'; rule: RefusalRule; detail: string };

export type DraftCheck = { ok: true; schema: string; note: string } & Verdict;

/** The standard rules' verdict on a question, from its text and schema alone: parser, typer, release rule. No data. */
function judge(text: string, schema: Schema): Verdict {
  try {
    const probe: Probe = { id: '', text, schemaId: schema.id, sender: '', sig: '' };
    const typed = typeProbe(probe, parseProbe(text), schema);
    const d = releaseRule(typed);
    return d.kind === 'release'
      ? { verdict: 'release', costBits: d.costBits, label: typed.resultLabel }
      : { verdict: 'refuse', rule: d.rule, detail: d.detail };
  } catch (e) {
    if (e instanceof ProbeError) return { verdict: 'refuse', rule: e.rule, detail: e.detail };
    throw e;
  }
}

/**
 * `veil-draft-probe-check`: would this question be released, and at what cost in bits? Parser, typer and release rule
 * only, from the text and the schema, so it needs no user, no storage and no data. The data owner's gate has the last
 * word (its own label overrides, its budget), which the note says.
 */
export function mcpDraftProbeCheck(payload: McpPayload): DraftCheck | ToolFailure {
  try {
    const text = textOf(payload['text']);
    const schema = schemaOf(payload['schema']);
    return { ok: true, schema: schema.id, note: mcpCheckNote(), ...judge(text, schema) };
  } catch (e) {
    return failure(e);
  }
}

export interface SendReceipt {
  ok: true;
  probeId: string;
  scope: string;
  /** Who it went to: the partner id, and this site's display name for it ('' when it has none). */
  to: { partner: string; name: string };
  chosen: PartnerChoice;
  /** The standard rules' verdict from the text alone. Not a decision: the data owner's gate has its own labels and budget. */
  preview: Verdict;
  /** One fixed sentence on what the message that left held. */
  crossed: string;
  note: string;
}

/**
 * `veil-send-probe`: sends one typed question to a paired partner, through `probe.send` (the issue panel's own call).
 * The question is signed with this site's key, queued, charged and decided on the other side; this tool never sees the
 * decision. It does not pre-screen the text: whether it may be answered is the data owner's gate's call alone (I-2). The
 * receipt says who it went to and why, what the standard rules expect (computed after the send, from the text alone), and
 * what left this site.
 */
export async function mcpSendProbe(deps: Deps, payload: McpPayload, context?: McpContext): Promise<SendReceipt | ToolFailure> {
  return guarded(deps, 'send-probe', async () => {
    const caller = callerOf(context);
    const scope = scopeOf(payload['scope']);
    await assertCanSee(deps, keyOfScope(scope)); // first, so a person who may not see the ticket is also not told which partners exist
    const text = textOf(payload['text']);
    const schema = schemaOf(payload['schema']);
    const to = await pickPartner(deps, payload['partner']);
    const giveBack = await takeSendSlot(deps);
    try {
      const { probeId } = await callResolver(deps, 'probe.send', { partner: to.id, text, schemaId: schema.id, scope }, caller);
      return {
        ok: true,
        probeId,
        scope,
        to: { partner: to.id, name: to.name },
        chosen: to.chosen,
        preview: judge(text, schema),
        crossed: mcpSendCrossed(),
        note: mcpSendNote(to.chosen, to.name === '' ? to.id : to.name),
      };
    } catch (e) {
      // A `probe: ...` refusal is thrown before `probe.send` saves or sends anything, so nothing left this site. Any other
      // failure may have happened after the question was saved, so its place stays used.
      if (e instanceof Error && e.message.startsWith('probe: ')) await giveBack();
      throw e;
    }
  });
}

export interface AnswerLine {
  probeId: string;
  probeText: string;
  value: boolean | number | number[];
  costBits: number;
}

export interface UnansweredLine {
  probeId: string;
  probeText: string;
  /** `sent`: no reply yet. `refused` or `withheld`: the data owner said no and nothing came back. `expired`: no reply in time. */
  status: 'sent' | 'refused' | 'withheld' | 'expired';
  rule?: string;
}

/**
 * `veil-list-answers`: the answers for one ticket, and the questions sent with no answer and why. Reads `answers.list`
 * and this site's own sent-question records; an answer is the typed value the gate released (yes/no, a bucket, an index).
 * Only questions THIS site sent are listed (security review p1): `answers.list` also holds the partner's questions this
 * site answered as data owner, and their text is the partner's words, not ours to hand to an outside agent. A ticket key
 * is also only unique per site, so two partners can both have an ACME-12; when this scope holds questions sent to more
 * than one partner the agent must name one, and only that partner's are listed.
 * ponytail: not paged; a ticket's questions are few. Page it if one ever holds hundreds.
 */
export async function mcpListAnswers(
  deps: Deps,
  payload: McpPayload,
  context?: McpContext,
): Promise<{ ok: true; scope: string; answers: AnswerLine[]; unanswered: UnansweredLine[]; notes: string[] } | ToolFailure> {
  return guarded(deps, 'list-answers', async () => {
    const caller = callerOf(context);
    const scope = scopeOf(payload['scope']);
    await assertCanSee(deps, keyOfScope(scope));
    const sent = await outProbesOfScope(deps, scope);
    const named = absent(payload['partner']) ? undefined : partnerIdOf(payload['partner']);
    const asked = [...new Set(sent.map((o) => o.to))];
    if (named === undefined && asked.length > 1) {
      const all = await listPartners(deps);
      return bad(`name one partner: ${asked.map((id) => labelOf(all, id)).join(', ')}`);
    }
    const mine = sent.filter((o) => named === undefined || o.to === named);
    const ids = new Set(mine.map((o) => o.probe.id));
    const found = await callResolver(deps, 'answers.list', { scope }, caller);
    const answers = found
      .filter((a) => ids.has(a.probeId))
      .map((a) => ({ probeId: a.probeId, probeText: a.probeText, value: a.value, costBits: a.costBits }));
    const unanswered: UnansweredLine[] = mine.flatMap((o) =>
      o.status === 'answered'
        ? []
        : [{ probeId: o.probe.id, probeText: o.probe.text, status: o.status, ...(o.rule === undefined ? {} : { rule: o.rule }) }],
    );
    return { ok: true, scope, answers, unanswered, notes: mcpAnswersNotes() };
  });
}

export interface DateLine {
  partner: string;
  issueKey: string;
  milestoneRef: string;
  /** The ladder step: the plan fits within this many working days. */
  workingDays: number;
  verifiedAt: string;
}

/**
 * `veil-verified-dates`: the verified dates this site holds, newest per milestone, for one partner or all of them. It
 * reads the same Inspector rows the Veil page reads, so it lists what already crossed and asks for nothing new.
 */
export async function mcpVerifiedDates(
  deps: Deps,
  payload: McpPayload,
  context?: McpContext,
): Promise<{ ok: true; dates: DateLine[]; notes: string[] } | ToolFailure> {
  return guarded(deps, 'verified-dates', async () => {
    const caller = callerOf(context);
    const named = absent(payload['partner']) ? undefined : partnerIdOf(payload['partner']);
    const partners = named === undefined ? (await listPartners(deps)).map((p) => p.id) : [named];
    const invoke: Invoke = (name, request) => callResolver(deps, name, request, caller);
    const dates: DateLine[] = [];
    // RV-09: a date is listed only for a ticket this person can see; one read per ticket, however many dates it has.
    // ponytail: sequential reads; the tickets with a verified date are few. Batch them if a site ever holds hundreds.
    const visible = new Map<string, boolean>();
    const canSee = async (key: string): Promise<boolean> => {
      if (!visible.has(key)) visible.set(key, await assertCanSee(deps, key).then(() => true, () => false));
      return visible.get(key) === true;
    };
    for (const partner of partners) {
      for (const b of receivedBounds(await loadCrossings(invoke, partner))) {
        if (!(await canSee(b.issueKey))) continue;
        dates.push({ partner, issueKey: b.issueKey, milestoneRef: b.milestoneRef, workingDays: b.days, verifiedAt: b.at });
      }
    }
    return { ok: true, dates, notes: dates.length === 0 ? [mcpNoDates()] : mcpDatesNotes() };
  });
}
