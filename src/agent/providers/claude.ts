// Claude through the Messages API (api.anthropic.com is in the manifest's egress list). Key and model come from Forge
// variables only (I-8); no model name is written in code. The input types carry gated history or the schema, never file content (I-6).
import { CLAUDE_DAILY_CAP_USD, MODEL_MAX_OUTPUT_TOKENS, MODEL_TIMEOUT_MS } from '@veil/core';
import type { Deps } from '../../deps';
import { CLAIM_SYSTEM_PROMPT, SYSTEM_PROMPT, addSpend, claimTurn, parseReply, underCap, userTurn } from './shared';
import type { ModelProvider } from './types';

const URL = 'https://api.anthropic.com/v1/messages';
const KEY_VAR = 'ANTHROPIC_API_KEY';
const MODEL_VAR = 'VEIL_CLAUDE_MODEL';

export function claudeProvider(deps: Deps): ModelProvider {
  /** One call: `system` and `user` in, the reply's text out. Both entry points below go through it. */
  async function ask(system: string, user: string): Promise<string> {
    const key = deps.env(KEY_VAR);
    const model = deps.env(MODEL_VAR);
    if (key === undefined || model === undefined) return '';
    await addSpend(deps, 'claude');
    // VERIFY IN FORGE (U-03): fetch to api.anthropic.com is allowed by `external.fetch.backend` in the manifest.
    const res = await deps.platform.http.post(
      URL,
      JSON.stringify({
        model,
        max_tokens: MODEL_MAX_OUTPUT_TOKENS,
        // Current Claude models think by default and thinking counts against max_tokens; low effort keeps the reply
        // inside MODEL_MAX_OUTPUT_TOKENS and MODEL_TIMEOUT_MS. VERIFY with a live call (owner's key, Forge variable).
        output_config: { effort: 'low' },
        system,
        messages: [{ role: 'user', content: user }],
      }),
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      MODEL_TIMEOUT_MS,
    );
    if (res.status < 200 || res.status >= 300) throw new Error(`claude: status ${res.status}`);
    const body = JSON.parse(res.text) as { content?: { type?: string; text?: string }[] };
    return body.content?.find((c) => c.type === 'text')?.text ?? '';
  }

  return {
    name: 'claude',
    available: async () =>
      deps.env(KEY_VAR) !== undefined &&
      deps.env(MODEL_VAR) !== undefined &&
      (await underCap(deps, 'claude', CLAUDE_DAILY_CAP_USD)),
    suggest: async (input) => parseReply(await ask(SYSTEM_PROMPT, userTurn(input))),
    draftClaim: async (input) => parseReply(await ask(CLAIM_SYSTEM_PROMPT, claimTurn(input))),
  };
}
