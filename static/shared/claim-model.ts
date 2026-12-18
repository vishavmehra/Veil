// Asking a model to draft a question from English (`agent.claim`, P1 item 11) and putting what came back into words. Kept
// apart from the component so each outcome can be tested without a screen. The call carries the person's sentence and a
// schema id only; what comes back is text for the question box, which the person reads, edits and sends themselves.
import type { AgentProviderName, EnglishResult } from '@veil/core';
import type { Invoke } from './bridge';
import { t } from './copy';

type Named = Exclude<AgentProviderName, 'none'>;

/** What came of asking. `none`: no model was asked (none set up, or the paid step is locked). `dropped`: one was, and its reply did not pass. */
export type ModelState =
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'drafted'; provider: Named }
  | { kind: 'none' }
  | { kind: 'dropped'; provider: Named }
  | { kind: 'failed'; reason: string };

export interface ModelOutcome {
  state: ModelState;
  /** The question a model proposed that passed the checker, when one did. */
  draft?: string;
}

/** A model is offered only after the built-in drafter has tried and made no question. Before that there is nothing to offer. */
export const offersModel = (result: EnglishResult | undefined): boolean => result !== undefined && result.drafts.length === 0;

/** Never throws: a call that fails is an outcome the screen shows. */
export async function askModel(invoke: Invoke, english: string, schemaId: string): Promise<ModelOutcome> {
  try {
    const r = await invoke('agent.claim', { english, schemaId });
    if (r.provider === 'none') return { state: { kind: 'none' } };
    if (r.draft === undefined) return { state: { kind: 'dropped', provider: r.provider } };
    return { state: { kind: 'drafted', provider: r.provider }, draft: r.draft };
  } catch (e) {
    return { state: { kind: 'failed', reason: e instanceof Error ? e.message : String(e) } };
  }
}

/** The sentence for a state, or undefined when there is nothing to say yet. A failure is returned as `error`. */
export function modelSaid(state: ModelState): { text: string; error: boolean } | undefined {
  switch (state.kind) {
    case 'idle':
    case 'asking':
      return undefined;
    case 'drafted':
      return { text: t('tx.claim.model.drafted', { provider: t(`tx.provider.${state.provider}`) }), error: false };
    case 'none':
      return { text: t('tx.claim.model.none'), error: false };
    case 'dropped':
      return { text: t('tx.claim.model.dropped', { provider: t(`tx.provider.${state.provider}`) }), error: false };
    case 'failed':
      return { text: t('tx.claim.model.failed', { reason: state.reason }), error: true };
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
