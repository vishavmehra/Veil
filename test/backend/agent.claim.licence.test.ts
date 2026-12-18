// `agent.claim` with the licence switch ON (mocked: the shipped value is off). The model step is the paid part of the
// agent (P2 billing): an inactive licence is not asked a model, exactly as `agent.next` does not ask one. Drafting by the
// panel's own deterministic drafter is in the browser and is unaffected.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  LICENCE_GATING_ENABLED: true,
}));

const { callResolver } = await import('../../src/resolvers');
const { makeSite } = await import('./harness');

const DRAFT = 'from requests where status == 500 return exists() as bool';
const reply = JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ probes: [{ text: DRAFT }] }) }] });

function site() {
  const s = makeSite('s');
  s.env.ANTHROPIC_API_KEY = 'fake-key-1';
  s.env.VEIL_CLAUDE_MODEL = 'test-model';
  s.platform.http.responder = () => ({ status: 200, text: reply });
  return s;
}
const req = { english: 'any server errors', schemaId: 'har/1' };

describe('agent.claim and the licence', () => {
  it('an inactive licence gets no model: the answer is the same as with no key, and nothing is sent', async () => {
    const s = site();
    expect(await callResolver(s.deps, 'agent.claim', req, { license: { active: false } })).toEqual({ provider: 'none' });
    expect(s.platform.http.sent).toEqual([]);
  });

  it('an active licence, and a call that carries none, ask the model', async () => {
    for (const ctx of [{ license: { active: true } }, {}]) {
      const s = site();
      expect(await callResolver(s.deps, 'agent.claim', req, ctx)).toEqual({ draft: DRAFT, provider: 'claude' });
      expect(s.platform.http.sent).toHaveLength(1);
    }
  });

  it('a licence in the request is not read', async () => {
    const s = site();
    const spoof = { ...req, license: { active: true } };
    expect(await callResolver(s.deps, 'agent.claim', spoof as never, { license: { active: false } })).toEqual({ provider: 'none' });
  });
});
