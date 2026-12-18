// AT-14 through the real backend: the vendor's `agent.next` (provider `none`, no model, no key), its probes sent to a
// paired data owner whose real engine answers them from the real sample file, until the agent concludes. The planner's
// guarantees on every pack cause are `test/core/agent.planner.test.ts`; the pack and file as data are
// `test/ui/demo.flow.test.ts`. What this adds is the loop as the panel runs it, across two sites: fewer than 10 probes,
// fewer than 16 bits, the planted cause named, and every statement the panel shows tied to an answer that crossed.
import { DEFAULT_TICKET_BUDGET_BITS } from '@veil/core';
import type { AnswerItem } from '@veil/core';
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import { diagnosisView } from '../../static/shared/diagnosis-view';
import { call, makeSite, pair, SCOPE } from '../backend/harness';
import { openDevice, runAgent } from './support';

const probeTextOf = (id: string): string => packJson.probes.find((p) => p.id === id)?.text ?? '';

async function run() {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA, orgB } = await pair(owner, vendor);
  const device = await openDevice(owner);
  const agent = await runAgent(vendor, orgA, device);
  const answers: AnswerItem[] = await call(vendor, 'answers.list', { scope: SCOPE });
  return { owner, vendor, orgA, orgB, agent, answers };
}

describe('AT-14: the agent names the cause with no model, within the probe and bit limits, citing answers', () => {
  it('names the planted cause in fewer than 10 probes and fewer than 16 bits', async () => {
    const { owner, orgB, agent, answers } = await run();
    expect(agent.provider).toBe('none');
    const d = JSON.parse(agent.diagnosis) as { kind: string; cause?: string; citations: string[] };
    expect(d.kind).toBe('cause');
    expect(d.cause).toBe('cz.old-cookie');
    expect(agent.sent.length).toBeGreaterThan(0);
    expect(agent.sent.length).toBeLessThan(10);
    const spent = (await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE })).spentBits;
    expect(spent).toBeLessThan(DEFAULT_TICKET_BUDGET_BITS);
    expect(answers.reduce((n, a) => n + a.costBits, 0)).toBe(spent); // what the vendor was told it cost is what was charged
    expect(answers).toHaveLength(agent.sent.length); // every question was answered: none refused or withheld
  });

  it('every statement cites answers that crossed: each citation is a question the agent sent and an answer it received', async () => {
    const { agent, answers } = await run();
    const d = JSON.parse(agent.diagnosis) as { citations: string[] };
    expect(d.citations.length).toBeGreaterThan(0);
    const sentTexts = agent.sent.map((s) => s.text);
    for (const id of d.citations) {
      expect(sentTexts, id).toContain(probeTextOf(id));
      expect(answers.find((a) => a.probeText === probeTextOf(id)), id).toBeDefined();
    }
    // What the screen says: the cause in words, and under it the cited questions each with the answer that came back.
    const view = diagnosisView(agent.diagnosis, answers);
    expect(view.kind).toBe('cause');
    expect(view.title).not.toBe('');
    expect(view.cited).toHaveLength(d.citations.length);
    for (const c of view.cited) {
      expect(c.question).not.toBe('');
      expect(c.answer).not.toBe('');
    }
    expect(view.basis).not.toBe('');
  });

  it('uses no model and sends nothing but envelopes to the paired site', async () => {
    const { vendor, owner } = await run();
    for (const site of [vendor, owner]) {
      const others = site.platform.http.sent.filter((r) => ![vendor.url, owner.url].includes(r.url));
      expect(others, site.name).toEqual([]);
    }
    expect(vendor.logs.some((l) => l.includes('agent.provider'))).toBe(false);
  });

  it('asks the same questions in the same order on every run', async () => {
    const first = await run();
    const second = await run();
    expect(second.agent.sent.map((s) => s.text)).toEqual(first.agent.sent.map((s) => s.text));
    expect(second.agent.diagnosis).toBe(first.agent.diagnosis);
  });
});
