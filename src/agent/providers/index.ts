// The provider chain (technical-doc §7.4): the first available provider that answers wins; an error or a timeout moves
// to the next; `none` is always last, so the planner can always run alone. `rovo` is the agent platform itself and has
// no backend call, so it is skipped here.
import type { AgentProviderName } from '@veil/core';
import type { Deps } from '../../deps';
import { claudeProvider } from './claude';
import { noneProvider } from './none';
import { META, NEBIUS, openAiCompatibleProvider } from './openai-compatible';
import type { ClaimInput, ModelProvider, SuggestInput, Suggestion } from './types';

const DEFAULT_ORDER = 'rovo,claude,nebius,meta';

export function providerChain(deps: Deps): ModelProvider[] {
  const order = (deps.env('VEIL_MODEL_PROVIDERS') ?? DEFAULT_ORDER).split(',').map((s) => s.trim());
  const chain: ModelProvider[] = [];
  for (const name of order) {
    if (name === 'claude') chain.push(claudeProvider(deps));
    else if (name === 'nebius') chain.push(openAiCompatibleProvider(deps, NEBIUS));
    else if (name === 'meta') chain.push(openAiCompatibleProvider(deps, META));
  }
  return [...chain, noneProvider];
}

/** Probe drafts from the first provider that works. Never throws: a model that fails is a model that suggested nothing. */
export async function suggestWithChain(deps: Deps, input: SuggestInput): Promise<Suggestion> {
  for (const provider of providerChain(deps)) {
    try {
      if (!(await provider.available())) continue;
      return await provider.suggest(input);
    } catch {
      deps.log('agent.provider_failed', { provider: provider.name });
    }
  }
  return { probes: [] };
}

/**
 * A question drafted from English by the first available provider, and which provider it was (`none` when no model was
 * asked). Never throws, like `suggestWithChain`: a model that fails is a model that drafted nothing.
 */
export async function claimWithChain(
  deps: Deps,
  input: ClaimInput,
): Promise<{ provider: AgentProviderName; probes: string[] }> {
  for (const provider of providerChain(deps)) {
    try {
      if (!(await provider.available())) continue;
      return { provider: provider.name, probes: (await provider.draftClaim(input)).probes };
    } catch {
      deps.log('agent.provider_failed', { provider: provider.name });
    }
  }
  return { provider: 'none', probes: [] };
}
