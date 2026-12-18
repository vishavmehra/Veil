// P2 Marketplace billing, backend half, with the switch ON (mocked: the shipped value is off). The product rule under
// test (docs/plans/p2-marketplace-billing.md §0, §3): an inactive licence loses the two paid features and nothing else.
// The gate, the ledger, the log, the Inspector, pairing and the planner keep working; a missing licence is not "inactive".
import { describe, expect, it, vi } from 'vitest';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  LICENCE_GATING_ENABLED: true,
}));

const { LICENCE_GATING_ENABLED, RESOLVER_NAMES } = await import('@veil/core');
const { callResolver } = await import('../../src/resolvers');
const { listBoundRequestsIn } = await import('../../src/resolvers/schedule');
const { makeSite, orgOf, pair, PUBLIC_PROBE, SCOPE } = await import('./harness');
type Site = ReturnType<typeof makeSite>;

const INACTIVE = { license: { active: false } };
const ACTIVE = { license: { active: true } };
const ADVANCED = { license: { active: true, capabilitySet: 'capabilityAdvanced' } };
const PAID = ['schedule.request', 'schedule.snapshot', 'schedule.commit', 'schedule.refresh', 'schedule.submit'] as const;

const DRAFT = 'from requests where status == 500 return count() in buckets [0, 1, 5]';
const reply = (text: string) => JSON.stringify({ content: [{ type: 'text', text }] });

describe('the mock took effect', () => {
  it('the switch is on in this file', () => {
    expect(LICENCE_GATING_ENABLED).toBe(true);
  });
});

describe('an inactive licence: the paid schedule resolvers are refused', () => {
  it('refuses each, before anything is read or written, with the feature named and nothing else', async () => {
    const cust = makeSite('cust');
    const writes = cust.store.writes.length;
    for (const name of PAID) {
      const outcome = await callResolver(cust.deps, name, {} as never, INACTIVE).then(
        () => 'resolved',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
      expect(outcome, name).toBe('licence-required: commitments');
    }
    expect(cust.store.writes.length).toBe(writes);
  });

  it('a licence smuggled into the request payload does not unlock it', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup } = await pair(sup, cust);
    const spoof = { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-1', license: { active: true } };
    await expect(callResolver(cust.deps, 'schedule.request', spoof as never, INACTIVE)).rejects.toThrow(
      'licence-required: commitments',
    );
  });
});

describe('an inactive licence: protection and audit are untouched', () => {
  it('pairing, probes, the ledger, the log, the Inspector and the policy all still work', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    // Pairing happened through the unguarded handlers; now every protective resolver through the guarded door.
    const listed = await callResolver(a.deps, 'partner.list', {}, INACTIVE);
    expect(listed.partners.map((p) => p.id)).toContain(orgB);
    const sent = await callResolver(
      a.deps,
      'probe.send',
      { partner: orgB, text: PUBLIC_PROBE, schemaId: 'har/1', scope: SCOPE },
      INACTIVE,
    );
    expect(sent.probeId).toMatch(/\S/);
    const inbox = await callResolver(b.deps, 'probe.inbox', { scope: SCOPE }, INACTIVE);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.decision.kind).toBe('release');
    await expect(callResolver(b.deps, 'ledger.get', { partner: orgA, scope: SCOPE }, INACTIVE)).resolves.toBeDefined();
    await expect(callResolver(b.deps, 'gate.getPolicy', { scope: SCOPE }, INACTIVE)).resolves.toBeDefined();
    await expect(callResolver(a.deps, 'log.head', {}, INACTIVE)).resolves.toBeDefined();
    await expect(callResolver(a.deps, 'inspector.timeline', { partner: orgB, cursor: null }, INACTIVE)).resolves.toBeDefined();
    await expect(callResolver(a.deps, 'answers.list', { scope: SCOPE }, INACTIVE)).resolves.toBeDefined();
  });

  it('every resolver outside the two paid features gets past the guard (it may fail later, never with a licence error)', async () => {
    const site = makeSite('s');
    for (const name of RESOLVER_NAMES) {
      if ((PAID as readonly string[]).includes(name)) continue;
      const outcome = await callResolver(site.deps, name, {} as never, INACTIVE).then(
        () => 'ok',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
      expect(outcome, name).not.toMatch(/licence-required/);
    }
  });

  it('receiving is never gated: a paying customer can ask a supplier whose own licence is inactive', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
    await callResolver(
      cust.deps,
      'schedule.request',
      { partner: orgSup, issueKey: 'CUST-7', milestoneRef: '1' },
      ACTIVE,
    );
    // The supplier's inbound handler takes no licence at all (P-11 order), so its state cannot matter.
    expect((await listBoundRequestsIn(sup.deps, orgCust)).map((r) => r.ref)).toEqual(['1']);
  });
});

describe('a licence that is active, or absent, keeps everything', () => {
  it.each([
    ['active (no edition)', ACTIVE],
    ['active, advanced edition', ADVANCED],
    ['absent: development, staging, unlisted', {}],
    ['an object with no flag', { license: {} }],
  ])('%s', async (_label, ctx) => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup } = await pair(sup, cust);
    sup.platform.jira.issues.set('SUP-1', {
      key: 'SUP-1',
      summary: 's',
      resolved: false,
      remainingSeconds: 8 * 3600,
      blockedBy: [],
      blocks: [],
    });
    await expect(
      callResolver(cust.deps, 'schedule.request', { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-1' }, ctx),
    ).resolves.toEqual({ ok: true });
    await expect(callResolver(sup.deps, 'schedule.snapshot', { milestone: 'SUP-1' }, ctx)).resolves.toBeDefined();
  });
});

describe('agent.next: the model step is the paid part, the planner is not', () => {
  const withClaude = (s: Site): Site => {
    s.env.ANTHROPIC_API_KEY = 'test-key-not-a-secret';
    s.env.VEIL_CLAUDE_MODEL = 'test-model';
    return s;
  };

  /** Calls to the Anthropic host, answered with a usable draft. */
  function claudeAnswers(s: Site): string[] {
    const asked: string[] = [];
    const rest = s.platform.http.responder;
    s.platform.http.responder = (req) => {
      if (!req.url.startsWith('https://api.anthropic.com/')) return rest(req);
      asked.push(req.url);
      return { status: 200, text: reply(JSON.stringify({ probes: [{ text: DRAFT }] })) };
    };
    return asked;
  }

  /** The data owner never answers, so the planner runs out of questions: walk it there and return its last reply. */
  async function untilPlannerHasNone(b: Site, orgA: string, ctx: object) {
    for (let step = 0; step < 30; step++) {
      const n = await callResolver(b.deps, 'agent.next', { scope: SCOPE }, ctx);
      if (n.provider !== 'none' || 'diagnosis' in n) return n;
      await callResolver(b.deps, 'probe.send', { partner: orgA, text: n.probeText, schemaId: 'har/1', scope: SCOPE }, ctx);
    }
    throw new Error('the planner never ran out of questions');
  }

  it('control: with an active licence the model is asked once the planner has nothing left', async () => {
    const a = makeSite('a');
    const b = withClaude(makeSite('b'));
    const { orgA } = await pair(a, b);
    const asked = claudeAnswers(b);
    const n = await untilPlannerHasNone(b, orgA, ACTIVE);
    expect(n).toMatchObject({ provider: 'claude', probeText: DRAFT });
    expect(asked.length).toBeGreaterThan(0);
  });

  it('an inactive licence: the planner still asks every question and still concludes, and the model is never called or named', async () => {
    const a = makeSite('a');
    const b = withClaude(makeSite('b'));
    const { orgA } = await pair(a, b);
    const asked = claudeAnswers(b);
    const first = await callResolver(b.deps, 'agent.next', { scope: SCOPE }, INACTIVE);
    expect('probeText' in first).toBe(true); // the checklist question, as without a model
    expect(first).toMatchObject({ provider: 'none' });
    expect(first).not.toHaveProperty('standby'); // a locked model is not "set up"
    const last = await untilPlannerHasNone(b, orgA, INACTIVE);
    expect('diagnosis' in last).toBe(true);
    expect(last).toMatchObject({ provider: 'none' });
    expect(last).not.toHaveProperty('standby');
    expect(asked).toEqual([]);
    expect(b.platform.http.sent.filter((r) => !r.url.startsWith(a.url))).toEqual([]); // only the partner was ever written to
  });

  it('no licence at all (a judge install) is not locked: the model is still asked', async () => {
    const a = makeSite('a');
    const b = withClaude(makeSite('b'));
    const { orgA } = await pair(a, b);
    claudeAnswers(b);
    const n = await untilPlannerHasNone(b, orgA, {});
    expect(n).toMatchObject({ provider: 'claude' });
  });
});

describe('the org id helper still resolves (the harness is not disturbed by the mock)', () => {
  it('reads an organisation id', async () => {
    expect(await orgOf(makeSite('x'))).toMatch(/^[0-9a-f]{32}$/);
  });
});
