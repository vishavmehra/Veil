// `agent.claim` (P1 item 11, the model route of English-to-claim, D-87). The panel's own drafter has already failed to
// turn the sentence into a question; this asks a model, through the same provider chain as `agent.next`, and returns its
// draft only if the real parser, typer and release rule all accept it. The draft is text for the person to read, edit and
// send themselves: nothing here sends a probe, charges a bit or touches a ledger. A reply that does not pass is dropped.
//
// I-6: a model is given `buildClaimInput(english, schema)` and nothing else. The schema is looked up here by id, so the
// field list is not the browser's word, and this function has no file, no record and no ticket to give. `agent.next`'s
// paid model step and its daily caps apply as they do there (P2 billing; the providers' own caps).
import { SCHEMAS, assess, buildClaimInput, type ResolverRequest, type ResolverResponse } from '@veil/core';
import type { CallContext, Deps } from '../deps';
import { claimWithChain } from '../agent/providers';
import { agentModelAllowed } from '../store/licence';

export async function agentClaim(
  deps: Deps,
  req: ResolverRequest<'agent.claim'>,
  ctx: CallContext = {},
): Promise<ResolverResponse<'agent.claim'>> {
  if (typeof req.english !== 'string' || typeof req.schemaId !== 'string') throw new Error('agent.claim: bad request');
  const schema = Object.hasOwn(SCHEMAS, req.schemaId) ? SCHEMAS[req.schemaId] : undefined;
  if (schema === undefined) throw new Error('agent.claim: unknown schema');
  const input = buildClaimInput(req.english, schema);
  if (input.english === '') throw new Error('agent.claim: nothing to draft from');
  if (!agentModelAllowed(ctx)) return { provider: 'none' }; // a locked model is not asked, as with no key

  const { provider, probes } = await claimWithChain(deps, input);
  const draft = probes.find((text) => assess(text, schema) !== undefined);
  return draft === undefined ? { provider } : { draft, provider };
}
