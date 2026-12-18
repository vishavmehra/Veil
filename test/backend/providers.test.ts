import { describe, expect, it } from 'vitest';
import { CLAUDE_DAILY_CAP_USD, MODEL_DRAFTS_PER_TURN } from '@veil/core';
import { providerChain, suggestWithChain } from '../../src/agent/providers';
import type { SuggestInput } from '../../src/agent/providers/types';
import { makeSite } from './harness';

const INPUT: SuggestInput = {
  ticketText: 'Users are logged out after a few minutes.',
  pack: {
    id: 'pk.x/1',
    symptom: 'logged out',
    causes: [{ id: 'cz.a', title: 'refresh fails' }],
    probes: [
      { id: 'pb.a', text: 'from requests return count() in buckets [0, 1]', label: 'public', costBits: 0 },
    ],
  },
  history: [{ probeId: 'pb.a', probeText: 'from requests return count() in buckets [0, 1]', answer: 1 }],
  remainingBits: 5,
};

const DRAFT = 'from requests where status == 500 return count() in buckets [0, 1, 5]';
const claudeReply = (text: string) => JSON.stringify({ content: [{ type: 'text', text }] });
const chatReply = (text: string) => JSON.stringify({ choices: [{ message: { content: text } }] });

describe('providers: keys and availability (I-8)', () => {
  it('with no keys configured only `none` is available, and it suggests nothing', async () => {
    const s = makeSite('s');
    const available: string[] = [];
    for (const p of providerChain(s.deps)) if (await p.available()) available.push(p.name);
    expect(available).toEqual(['none']);
    expect(await suggestWithChain(s.deps, INPUT)).toEqual({ probes: [] });
    expect(s.platform.http.sent).toHaveLength(0);
  });

  it('a key without a model name is not enough', async () => {
    const s = makeSite('s');
    s.env.ANTHROPIC_API_KEY = 'sk-test-key';
    const claude = providerChain(s.deps).find((p) => p.name === 'claude');
    expect(await claude?.available()).toBe(false);
  });

  it('the provider order comes from VEIL_MODEL_PROVIDERS; unknown names and rovo are skipped; none is always last', () => {
    const s = makeSite('s');
    s.env.VEIL_MODEL_PROVIDERS = 'meta, rovo, bogus, claude';
    expect(providerChain(s.deps).map((p) => p.name)).toEqual(['meta', 'claude', 'none']);
  });
});

describe('claude provider', () => {
  function configured() {
    const s = makeSite('s');
    s.env.ANTHROPIC_API_KEY = 'sk-test-key';
    s.env.VEIL_CLAUDE_MODEL = 'test-model';
    s.platform.http.responder = () => ({
      status: 200,
      text: claudeReply(JSON.stringify({ probes: [{ text: DRAFT }] })),
    });
    return s;
  }

  it('posts to the Anthropic host with the key in a header only, and parses the draft', async () => {
    const s = configured();
    expect(await suggestWithChain(s.deps, INPUT)).toEqual({ probes: [DRAFT] });
    const req = s.platform.http.sent[0];
    expect(req?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req?.headers?.['x-api-key']).toBe('sk-test-key');
    expect(req?.body).not.toContain('sk-test-key');
    expect(JSON.parse(req?.body ?? '{}')).toMatchObject({ model: 'test-model', output_config: { effort: 'low' } });
    expect(s.logs.join('\n')).not.toContain('sk-test-key');
  });

  it('stops at the daily cap, and a new day starts a new count', async () => {
    const s = configured();
    const calls = Math.ceil(CLAUDE_DAILY_CAP_USD / 0.02);
    for (let i = 0; i < calls + 5; i++) await suggestWithChain(s.deps, INPUT);
    expect(s.platform.http.sent.length).toBeLessThanOrEqual(calls);
    expect(s.platform.http.sent.length).toBeGreaterThan(0);
    const before = s.platform.http.sent.length;
    s.clock.now += 24 * 3_600_000;
    await suggestWithChain(s.deps, INPUT);
    expect(s.platform.http.sent.length).toBe(before + 1);
  });

  it('an error falls through to the next provider; a nonsense reply means no suggestions, not a crash', async () => {
    const s = configured();
    s.env.NEBIUS_API_KEY = 'nb-key';
    s.env.VEIL_NEBIUS_MODEL = 'nb-model';
    s.platform.http.responder = (req) =>
      req.url.includes('anthropic')
        ? { status: 500, text: '' }
        : {
            status: 200,
            text: chatReply(`here you go: ${JSON.stringify({ probes: [{ text: DRAFT }, { text: 7 }] })}`),
          };
    expect(await suggestWithChain(s.deps, INPUT)).toEqual({ probes: [DRAFT] });
    expect(s.platform.http.sent.map((r) => r.url)).toEqual([
      'https://api.anthropic.com/v1/messages',
      'https://api.tokenfactory.nebius.com/v1/chat/completions',
    ]);

    s.platform.http.responder = () => ({ status: 200, text: claudeReply('I cannot help with that') });
    expect(await suggestWithChain(s.deps, INPUT)).toEqual({ probes: [] });
  });

  it('never returns more drafts than the per-turn limit', async () => {
    const s = configured();
    const many = Array.from({ length: MODEL_DRAFTS_PER_TURN + 3 }, () => ({ text: DRAFT }));
    s.platform.http.responder = () => ({ status: 200, text: claudeReply(JSON.stringify({ probes: many })) });
    expect((await suggestWithChain(s.deps, INPUT)).probes).toHaveLength(MODEL_DRAFTS_PER_TURN);
  });
});

describe('openai-compatible providers (D-26)', () => {
  it('Meta uses its own base URL and a bearer key; the base URL can be overridden by a variable', async () => {
    const s = makeSite('s');
    s.env.VEIL_MODEL_PROVIDERS = 'meta';
    s.env.META_API_KEY = 'meta-key';
    s.env.VEIL_META_MODEL = 'meta-model';
    s.platform.http.responder = () => ({
      status: 200,
      text: chatReply(JSON.stringify({ probes: [{ text: DRAFT }] })),
    });
    expect(await suggestWithChain(s.deps, INPUT)).toEqual({ probes: [DRAFT] });
    expect(s.platform.http.sent[0]?.url).toBe('https://api.meta.ai/v1/chat/completions');
    expect(s.platform.http.sent[0]?.headers?.Authorization).toBe('Bearer meta-key');

    s.env.VEIL_META_BASE_URL = 'https://api.meta.ai/v2/';
    await suggestWithChain(s.deps, INPUT);
    expect(s.platform.http.sent[1]?.url).toBe('https://api.meta.ai/v2/chat/completions');
  });
});
