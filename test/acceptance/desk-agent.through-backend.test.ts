// P2-3 desk-exports through the real backend: the vendor's agent loads the pack of the kind of file the ticket holds, sends
// its questions to a paired data owner whose browser engine answers them from a support-desk export (Zendesk, Freshdesk or
// ServiceNow) it read in the page, and concludes with the cause planted in that file. Provider `none`: no model, no key.
// The same loop on the request-log demo is `at-14.agent-through-backend.test.ts`.
import { AGENT_MAX_PROBES } from '@veil/core';
import type { AnswerItem } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { diagnosisViewFor } from '../../static/shared/diagnosis-view';
import { DESK_SCENARIOS, loadPackJson } from '../helpers/desk-scenarios';
import { call, makeSite, pair, SCOPE } from '../backend/harness';
import { allStrings, openDevice, runAgent } from './support';

const SECRET = 'SYNTHETIC-PRIVATE';

async function run(desk: (typeof DESK_SCENARIOS)[number], cause: string) {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA, orgB } = await pair(owner, vendor);
  const seen: { name: string; request: unknown }[] = [];
  const device = await openDevice(owner, desk.file(cause), (name, request) => seen.push({ name, request }), desk.schemaId);
  const agent = await runAgent(vendor, orgA, device, SCOPE, desk.schemaId);
  const answers: AnswerItem[] = await call(vendor, 'answers.list', { scope: SCOPE });
  return { owner, vendor, orgB, agent, answers, seen };
}

describe.each(DESK_SCENARIOS)('$name: the agent through the backend, provider none', (desk) => {
  const pack = loadPackJson(desk.json);

  it.each(pack.causes.map((c) => c.id))('names %s within the probe and bit limits, citing answers that crossed', async (cause) => {
    const { owner, orgB, agent, answers } = await run(desk, cause);
    expect(agent.provider).toBe('none');
    const d = JSON.parse(agent.diagnosis) as { kind: string; cause?: string; citations: string[] };
    expect(d.kind).toBe('cause');
    expect(d.cause).toBe(cause);
    expect(agent.sent.length).toBeGreaterThan(0);
    expect(agent.sent.length).toBeLessThanOrEqual(AGENT_MAX_PROBES);
    // Every question the agent sent is one of this pack's, and was answered: none refused, none withheld.
    const texts = new Set(pack.probes.map((p) => p.text));
    for (const s of agent.sent) expect(texts.has(s.text), s.text).toBe(true);
    expect(answers).toHaveLength(agent.sent.length);
    const spent = (await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).spentBits;
    expect(answers.reduce((n, a) => n + a.costBits, 0)).toBe(spent);
    // What the screen would say, from the same pack, names the cause in words and ties each statement to an answer.
    const view = diagnosisViewFor(agent.diagnosis, answers, desk.schemaId);
    expect(view.kind).toBe('cause');
    expect(view.title).toBe(pack.causes.find((c) => c.id === cause)?.title);
    expect(view.cited.length).toBe(d.citations.length);
    for (const c of view.cited) expect(c.answer).not.toBe('');
  });

  it('I-1: nothing the owner\'s browser or either site sent holds a word from the file', async () => {
    const { owner, vendor, agent, answers, seen } = await run(desk, 'cz.backlog');
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(allStrings(answers).join(' ')).not.toContain(SECRET);
    expect(agent.diagnosis).not.toContain(SECRET);
    for (const site of [owner, vendor]) expect(JSON.stringify(site.platform.http.sent)).not.toContain(SECRET);
  });

  it('the vendor asks the list of a different kind of file when told so, never this one\'s questions', async () => {
    const others = DESK_SCENARIOS.filter((d) => d.name !== desk.name);
    const own = new Set(pack.probes.map((p) => p.text));
    const { vendor } = await run(desk, 'cz.unowned');
    for (const other of others) {
      const next = await call(vendor, 'agent.next', { scope: 'ticket:OTHER-1', schemaId: other.schemaId });
      expect('probeText' in next).toBe(true);
      if ('probeText' in next) expect(own.has(next.probeText)).toBe(false);
    }
  });
});
