// p0-model-provider. Seen live on veil-dev (2026-12-17): the panel said "No model in use" with a Claude key and model
// name set. The planner leads and a model is asked only when the planner has no question left (D-21), so on the sample
// file the model is never asked and `agent.next` said `none`, the same as when no key exists. It now also says which
// model is set up but was not asked (`standby`).
import { describe, expect, it } from 'vitest';
import { K } from '../../src/state/keys';
import { call, makeSite, pair, SCOPE, type Site } from './harness';

const DRAFT = 'from requests where status == 500 return count() in buckets [0, 1, 5]';
const reply = (text: string) => JSON.stringify({ content: [{ type: 'text', text }] });

function withClaude(s: Site): Site {
  s.env.ANTHROPIC_API_KEY = 'test-key-not-a-secret';
  s.env.VEIL_CLAUDE_MODEL = 'test-model';
  return s;
}

/** Calls to the Anthropic host, answered with `status` and `text`. */
function claudeAnswers(s: Site, status: number, text: string): string[] {
  const asked: string[] = [];
  const rest = s.platform.http.responder;
  s.platform.http.responder = (req) => {
    if (!req.url.startsWith('https://api.anthropic.com/')) return rest(req);
    asked.push(req.url);
    return { status, text };
  };
  return asked;
}

const next = (s: Site) => call(s, 'agent.next', { scope: SCOPE });

/** The data owner never answers, so the planner runs out of questions: walk it there and return its last reply. */
async function untilPlannerHasNone(b: Site, orgA: string): Promise<Awaited<ReturnType<typeof next>>> {
  for (let step = 0; step < 30; step++) {
    const n = await next(b);
    if (n.provider !== 'none' || 'diagnosis' in n) return n;
    await call(b, 'probe.send', { partner: orgA, text: n.probeText, schemaId: 'har/1', scope: SCOPE });
  }
  throw new Error('the planner never ran out of questions');
}

describe('agent.next says which model is set up (standby) and which was called', () => {
  it('a question from the checklist with a model set up: provider none, standby names it, nothing is sent to it', async () => {
    const b = withClaude(makeSite('b'));
    const asked = claudeAnswers(b, 200, reply('{"probes":[]}'));
    const n = await next(b);
    expect(n).toMatchObject({ provider: 'none', standby: 'claude' });
    expect('probeText' in n).toBe(true);
    expect(asked).toEqual([]);
    expect(b.platform.http.sent).toEqual([]);
  });

  it('with no key, no model name, or the provider left out of VEIL_MODEL_PROVIDERS: no standby', async () => {
    const none = makeSite('a');
    expect(await next(none)).not.toHaveProperty('standby');

    const keyOnly = makeSite('k');
    keyOnly.env.ANTHROPIC_API_KEY = 'test-key-not-a-secret';
    expect(await next(keyOnly)).not.toHaveProperty('standby');

    const left = withClaude(makeSite('l'));
    left.env.VEIL_MODEL_PROVIDERS = 'nebius,meta';
    expect(await next(left)).not.toHaveProperty('standby');
  });

  it('a model whose daily cap is used up is not on standby', async () => {
    const b = withClaude(makeSite('b'));
    await b.store.set(K.spend('claude', new Date(b.clock.now).toISOString().slice(0, 10)), 2);
    expect(await next(b)).not.toHaveProperty('standby');
  });

  it('when the planner has none left and the model answers: it is named and not also on standby', async () => {
    const a = makeSite('a');
    const b = withClaude(makeSite('b'));
    const { orgA } = await pair(a, b);
    claudeAnswers(b, 200, reply(JSON.stringify({ probes: [{ text: DRAFT }] })));
    const n = await untilPlannerHasNone(b, orgA);
    expect(n).toMatchObject({ provider: 'claude', probeText: DRAFT });
    expect(n).not.toHaveProperty('standby');
  });

  it('when the planner has none left and the model call fails: still `none` (C-020), with the model on standby', async () => {
    const a = makeSite('a');
    const b = withClaude(makeSite('b'));
    const { orgA } = await pair(a, b);
    const asked = claudeAnswers(b, 404, '');
    const n = await untilPlannerHasNone(b, orgA);
    expect(asked.length).toBeGreaterThan(0); // it was called, and failed
    expect('diagnosis' in n).toBe(true);
    expect(n).toMatchObject({ provider: 'none', standby: 'claude' });
  });
});
