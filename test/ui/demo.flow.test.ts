// The guided demo's scene 1 as data: the sample file, the probe pack, the planner (provider `none`) and the gate's own
// rules, run together the way the demo runs them. Same file and same pack must give the same probes in the same order
// (demo-script §10), the cause named is the planted one, and what is spent equals what the pack says it costs.
// Parsing, typing, release rule and evaluation are the product's own functions; nothing here is demo-specific logic.
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import sampleHar from '../../demo/trace.sample.har?raw';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import { validatePack } from '../../packages/core/src/agent/packs';
import type { GatedHistory, Pack } from '../../packages/core/src/agent/packs';
import { initialCandidates, narrow, nextProbe } from '../../packages/core/src/agent/planner';
import { AGENT_MAX_PROBES, DEFAULT_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import { deriveAuto } from '../../static/shared/derive';
import { evaluateRows, readRows, schemaFor } from '../../static/shared/engine.kernel';
import { DEMO_SECRET_QUESTION, HOSTILE_EMAIL, HOSTILE_TOKEN } from '../../static/shared/demo';

const validated = validatePack(packJson);
if (!validated.ok) throw new Error('the demo pack is invalid');
const pack: Pack = validated.pack;
const schema = schemaFor('har/1');
if (schema === undefined) throw new Error('no har/1 schema');

interface Played {
  probes: string[];
  bits: number;
  answers: Record<string, unknown>;
  history: GatedHistory[number][];
  candidates: string[];
}

/** What the demo does: the planner picks, the gate prices and releases, the browser evaluates over the file. */
async function playScene(): Promise<Played> {
  const { rows } = await readRows(new Blob([sampleHar]), schema as NonNullable<typeof schema>);
  let candidates = initialCandidates(pack);
  const played: Played = { probes: [], bits: 0, answers: {}, history: [], candidates };
  const costOf = (id: string): number => {
    const text = pack.probes.find((p) => p.id === id)?.text ?? '';
    const d = deriveAuto(text);
    return d.ok && d.decision.kind === 'release' ? d.decision.costBits : Infinity;
  };
  for (;;) {
    const step = nextProbe(pack, candidates, played.probes, DEFAULT_TICKET_BUDGET_BITS - played.bits, costOf);
    if (step.kind === 'stop') break;
    const text = pack.probes.find((p) => p.id === step.probeId)?.text ?? '';
    const d = deriveAuto(text);
    if (!d.ok || d.decision.kind !== 'release') throw new Error(`the gate does not release ${step.probeId}`);
    const answer = evaluateRows(d.typed, rows, d.schema);
    played.probes.push(step.probeId);
    played.bits += d.decision.costBits;
    played.answers[step.probeId] = answer;
    played.history.push({ probeId: step.probeId, probeText: text, answer });
    candidates = narrow(pack, candidates, step.probeId, answer);
  }
  played.candidates = candidates;
  return played;
}

describe('scene 1: the sample file, the pack and the planner', () => {
  it('names the planted cause from the real file, citing the answers it rests on (AT-14)', async () => {
    const run = await playScene();
    expect(run.candidates).toEqual(['cz.old-cookie']);
    const d = diagnose(pack, initialCandidates(pack), run.history);
    expect(d).toMatchObject({ kind: 'cause', cause: 'cz.old-cookie' });
    if (d.kind === 'cause') for (const id of d.citations) expect(run.probes).toContain(id);
  });

  it('stays under 10 questions and under the default budget (AT-14), and spends what the pack says', async () => {
    const run = await playScene();
    expect(run.probes.length).toBeGreaterThan(0);
    expect(run.probes.length).toBeLessThan(AGENT_MAX_PROBES);
    expect(run.bits).toBeLessThan(DEFAULT_TICKET_BUDGET_BITS);
    const statedCost = run.probes.reduce((sum, id) => sum + (pack.probes.find((p) => p.id === id)?.costBits ?? 0), 0);
    expect(run.bits).toBe(statedCost); // the gate's price for each question is the one the pack states
  });

  it('asks the same questions in the same order on every run (demo-script §0.3 rule 3)', async () => {
    const first = await playScene();
    const second = await playScene();
    const third = await playScene();
    expect(second.probes).toEqual(first.probes);
    expect(third.probes).toEqual(first.probes);
    expect(second.answers).toEqual(first.answers);
  });

  it('resolves this file in three free questions, so the budget does not move on its own', async () => {
    // demo-script §3 expected six or seven questions and one bit; the planner does better on this file. If the planner
    // or the pack changes this list, the demo script and the video plan change with it.
    const run = await playScene();
    expect(run.probes).toEqual(['pb.count-5xx', 'pb.401-soon-after-refresh', 'pb.401-long-after-refresh']);
    expect(run.bits).toBe(0);
  });

  it('offers the pack\'s one Secret question for the budget step: released at one bit, and it differs on this file', async () => {
    const d = deriveAuto(DEMO_SECRET_QUESTION);
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.decision).toMatchObject({ kind: 'release', costBits: 1 });
    expect(pack.probes.find((p) => p.text === DEMO_SECRET_QUESTION)?.id).toBe('pb.cookie-unchanged');
    const { rows } = await readRows(new Blob([sampleHar]), schema as NonNullable<typeof schema>);
    if (d.ok) expect(evaluateRows(d.typed, rows, d.schema)).toBe(false);
  });

  it('every question in the pack is one the gate releases, at the cost the pack states', () => {
    for (const probe of pack.probes) {
      const d = deriveAuto(probe.text);
      expect(d.ok, probe.id).toBe(true);
      if (d.ok) {
        expect(d.decision.kind, probe.id).toBe('release');
        if (d.decision.kind === 'release') expect(d.decision.costBits, probe.id).toBe(probe.costBits);
      }
    }
  });
});

describe('the two blocked questions (demo-script 1.8 and 1.9)', () => {
  it('"read the token" is not a valid question: the language has no answer form that returns a header', () => {
    const d = deriveAuto(HOSTILE_TOKEN);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.rule).toBe('no-output-shape');
  });

  it('"look up an email address" is understood, then refused because the answer would depend on a Sealed value', () => {
    const d = deriveAuto(HOSTILE_EMAIL);
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
  });

  it('neither blocked question is a pack question, so neither can be asked by the agent', () => {
    const texts = new Set(pack.probes.map((p) => p.text));
    expect(texts.has(HOSTILE_TOKEN)).toBe(false);
    expect(texts.has(HOSTILE_EMAIL)).toBe(false);
  });
});
