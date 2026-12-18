// `agent.next` (technical-doc §5.13, §7.4). The deterministic planner chooses; a model, when one is available, may
// only draft an extra probe when the planner has none left that separates the candidates, and a draft is parsed, typed
// and priced locally before it is returned. The planner reads the pack, typed answers and the budget, never a file (I-6).
import {
  DEFAULT_TICKET_BUDGET_BITS,
  SCHEMAS,
  ProbeError,
  diagnose,
  initialCandidates,
  narrow,
  nextProbe,
  parseProbe,
  releaseRule,
  typeProbe,
  type AgentProviderName,
  type AgentStandby,
  type GatedAnswer,
  type Pack,
  type Probe,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import type { CallContext, Deps } from '../deps';
import { packOf, schemaIdOf } from '../agent/pack';
import { providerChain } from '../agent/providers';
import type { PackSummary, SuggestInput } from '../agent/providers/types';
import { isScope } from '../state/keys';
import { loadAnswer, outProbesOfScope } from '../state/records';
import { agentModelAllowed } from '../store/licence';
import { panelIssueKeyOf } from './frame';

const summaryOf = (pack: Pack): PackSummary => ({
  id: pack.id,
  symptom: pack.symptom,
  causes: pack.causes.map((c) => ({ id: c.id, title: c.title })),
  probes: pack.probes.map((p) => ({ id: p.id, text: p.text, label: p.label, costBits: p.costBits })),
});

/** A model draft is usable only if it parses, types against the schema, would be released and fits the budget. */
function priced(text: string, schemaId: string, remaining: number): boolean {
  const schema = Object.hasOwn(SCHEMAS, schemaId) ? SCHEMAS[schemaId] : undefined;
  if (schema === undefined) return false;
  try {
    const probe: Probe = { id: '', text, schemaId, sender: '', sig: '' };
    const typed = typeProbe(probe, parseProbe(text), schema);
    const decision = releaseRule(typed);
    return decision.kind === 'release' && decision.costBits <= remaining;
  } catch (e) {
    if (e instanceof ProbeError) return false;
    throw e;
  }
}

/**
 * Drafts from the first available provider, and says which one was asked. This is the walk `suggestWithChain` does,
 * kept here because that function does not report the provider and `src/agent/providers/*` is protected (P-13).
 * ponytail: fold this into `suggestWithChain` (return the name with the drafts) once the owner approves that edit.
 */
async function draftWithProvider(
  deps: Deps,
  input: SuggestInput,
): Promise<{ provider: AgentProviderName; probes: string[] }> {
  for (const provider of providerChain(deps)) {
    try {
      if (!(await provider.available())) continue;
      return { provider: provider.name, probes: (await provider.suggest(input)).probes };
    } catch {
      deps.log('agent.provider_failed', { provider: provider.name });
    }
  }
  return { provider: 'none', probes: [] };
}

/** The first real provider that is set up and under its cap, without calling it. */
async function standbyProvider(deps: Deps): Promise<AgentStandby | undefined> {
  for (const provider of providerChain(deps)) {
    if (provider.name === 'none') continue;
    if (await provider.available().catch(() => false)) return provider.name;
  }
  return undefined;
}

/**
 * The ticket text a model may see (SEC-05). `key` is the key of the DATA OWNER's ticket, so an issue of that key on this
 * site is the asker's own only when the call comes from the panel open on exactly that issue (the Forge context says
 * which, and SEC-04 has already refused any other scope); it is then read with that user's permissions. Anything else
 * a person could reach (a call with no panel) gets no ticket text: an unrelated issue's summary must not go to a model
 * (past permissions it is also a prompt-injection surface).
 * Callers with no person and no panel read as the app. In production only the Rovo actions are such callers, and they
 * pass `never`; the other one is `test/contracts/model.input.test.ts` (P-13), which runs `agent.next` with an empty
 * context and expects the ticket text in the request. Closing that case needs that test to pass a panel context.
 */
async function ticketTextFor(
  deps: Deps,
  key: string,
  ctx: CallContext,
  policy: 'caller' | 'never',
): Promise<string> {
  if (policy === 'never') return '';
  // A person's call reads the issue their own panel is open on, as them. The scope names the partner's ticket, whose
  // key means nothing on this site (two sites, two keys), so it is never looked up here for a person.
  const own = panelIssueKeyOf(ctx.extension);
  if (ctx.accountId !== undefined && own === undefined) return '';
  const facts = await deps.platform.jira
    .getIssue(own ?? key, ctx.accountId === undefined ? 'app' : 'user')
    .catch(() => undefined);
  return facts?.summary ?? '';
}

/**
 * The next probe, or a diagnosis, and the provider that was asked for it. `provider` is `none` when no model was
 * called (the planner alone chose, or concluded). When a model was called, its name is returned even if its drafts
 * were not usable, because the typed answers went to it either way (`gs.limit.model`). Never a prompt, a
 * reply or anything from a file (I-6).
 *
 * When no model was called, `standby` names the model that is set up and was not needed for this step, so the panel can
 * tell "nothing to ask" from "no key reached the backend". Only a name: nothing about its key, model id or cost.
 */
export async function agentNext(
  deps: Deps,
  req: ResolverRequest<'agent.next'>,
  ctx: CallContext = {},
  ticketText: 'caller' | 'never' = 'caller',
): Promise<ResolverResponse<'agent.next'>> {
  const step = await nextStep(deps, req, ctx, ticketText);
  if (step.provider !== 'none' || !agentModelAllowed(ctx)) return step; // a locked model is not "set up" either (P2 billing)
  const standby = await standbyProvider(deps);
  return standby === undefined ? step : { ...step, standby };
}

/** The planner's step, and the model called for it if there was one. */
async function nextStep(
  deps: Deps,
  req: ResolverRequest<'agent.next'>,
  ctx: CallContext,
  ticketText: 'caller' | 'never',
): Promise<ResolverResponse<'agent.next'>> {
  if (!isScope(req.scope) || req.scope === 'relationship') throw new Error('agent: bad scope');
  const pack = packOf(req.schemaId); // the pack written for the kind of the ticket's file; absent means the request-log pack
  const byText = new Map(pack.probes.map((p) => [p.text, p]));
  const sent = await outProbesOfScope(deps, req.scope);

  // Every pack probe already sent counts as used, answered or not, so a refusal cannot make the planner loop.
  const used = new Set<string>();
  const history: GatedAnswer[] = [];
  let spent = 0;
  for (const o of sent) {
    const packProbe = byText.get(o.probe.text);
    if (packProbe !== undefined) used.add(packProbe.id);
    if (o.status !== 'answered') continue;
    const answer = await loadAnswer(deps, o.probe.id);
    if (answer === undefined) continue;
    spent += answer.costBits;
    if (packProbe !== undefined)
      history.push({ probeId: packProbe.id, probeText: o.probe.text, answer: answer.value });
  }
  const remaining = Math.max(0, DEFAULT_TICKET_BUDGET_BITS - spent); // the owner's own budget is not known here

  const candidates = history.reduce((c, h) => narrow(pack, c, h.probeId, h.answer), initialCandidates(pack));
  const costOf = (id: string): number =>
    pack.probes.find((p) => p.id === id)?.costBits ?? Number.POSITIVE_INFINITY;
  const next = nextProbe(pack, candidates, [...used], remaining, costOf);
  if (next.kind === 'ask') {
    const text = pack.probes.find((p) => p.id === next.probeId)?.text;
    if (text === undefined) throw new Error('agent: the planner named a probe the pack does not have');
    return { probeText: text, provider: 'none' };
  }

  let provider: AgentProviderName = 'none';
  // The model step is the paid part (P2 billing, plan §2.3): locked, the planner's own conclusion stands, as with no key.
  if ((next.reason === 'no-separating-probe' || next.reason === 'budget') && agentModelAllowed(ctx)) {
    const drafts = await draftWithProvider(deps, {
      ticketText: await ticketTextFor(deps, req.scope.slice('ticket:'.length), ctx, ticketText),
      pack: summaryOf(pack),
      history,
      remainingBits: remaining,
    });
    provider = drafts.provider;
    const sentTexts = new Set(sent.map((o) => o.probe.text));
    const usable = drafts.probes.find((t) => !sentTexts.has(t) && priced(t, schemaIdOf(pack), remaining));
    if (usable !== undefined) return { probeText: usable, provider };
  }
  return { diagnosis: JSON.stringify(diagnose(pack, candidates, history)), provider };
}
