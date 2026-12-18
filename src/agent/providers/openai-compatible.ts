// One adapter for every provider that speaks the chat-completions format: Nebius Token Factory and the Meta model API
// (D-26). Base URLs, models and keys all come from Forge variables; nothing is hardcoded but the documented defaults.
import {
  META_DAILY_CAP_USD,
  MODEL_MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
  NEBIUS_DAILY_CAP_USD,
} from '@veil/core';
import type { Deps } from '../../deps';
import { CLAIM_SYSTEM_PROMPT, SYSTEM_PROMPT, addSpend, claimTurn, parseReply, underCap, userTurn } from './shared';
import type { ModelProvider } from './types';

interface Config {
  name: 'nebius' | 'meta';
  keyVar: string;
  baseVar: string;
  defaultBase: string;
  modelVar: string;
  capUsd: number;
}

export const NEBIUS: Config = {
  name: 'nebius',
  keyVar: 'NEBIUS_API_KEY',
  baseVar: 'VEIL_NEBIUS_BASE_URL',
  defaultBase: 'https://api.tokenfactory.nebius.com/v1/',
  modelVar: 'VEIL_NEBIUS_MODEL',
  capUsd: NEBIUS_DAILY_CAP_USD,
};

export const META: Config = {
  name: 'meta',
  keyVar: 'META_API_KEY',
  baseVar: 'VEIL_META_BASE_URL',
  defaultBase: 'https://api.meta.ai/v1',
  modelVar: 'VEIL_META_MODEL',
  capUsd: META_DAILY_CAP_USD,
};

export function openAiCompatibleProvider(deps: Deps, cfg: Config): ModelProvider {
  /** One call: `system` and `user` in, the reply's text out. Both entry points below go through it. */
  async function ask(system: string, user: string): Promise<string> {
    const key = deps.env(cfg.keyVar);
    const model = deps.env(cfg.modelVar);
    if (key === undefined || model === undefined) return '';
    const base = (deps.env(cfg.baseVar) ?? cfg.defaultBase).replace(/\/+$/, '');
    await addSpend(deps, cfg.name);
    // VERIFY IN FORGE (U-03): fetch to this host is allowed by `external.fetch.backend` in the manifest.
    const res = await deps.platform.http.post(
      `${base}/chat/completions`,
      JSON.stringify({
        model,
        max_tokens: MODEL_MAX_OUTPUT_TOKENS,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      { Authorization: `Bearer ${key}` },
      MODEL_TIMEOUT_MS,
    );
    if (res.status < 200 || res.status >= 300) throw new Error(`${cfg.name}: status ${res.status}`);
    const body = JSON.parse(res.text) as { choices?: { message?: { content?: string } }[] };
    return body.choices?.[0]?.message?.content ?? '';
  }

  return {
    name: cfg.name,
    available: async () =>
      deps.env(cfg.keyVar) !== undefined &&
      deps.env(cfg.modelVar) !== undefined &&
      (await underCap(deps, cfg.name, cfg.capUsd)),
    suggest: async (input) => parseReply(await ask(SYSTEM_PROMPT, userTurn(input))),
    draftClaim: async (input) => parseReply(await ask(CLAIM_SYSTEM_PROMPT, claimTurn(input))),
  };
}
