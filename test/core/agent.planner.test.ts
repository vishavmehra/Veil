import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import demoJson from '../../packs/demo.pack.json';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import type { Diagnosis } from '../../packages/core/src/agent/diagnosis';
import type { GatedHistory, Pack } from '../../packages/core/src/agent/packs';
import { validatePack } from '../../packages/core/src/agent/packs';
import { initialCandidates, narrow, nextProbe } from '../../packages/core/src/agent/planner';
import { AGENT_MAX_PROBES, DEFAULT_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import type { AnswerValue } from '../../packages/core/src/types/answer';

const validated = validatePack(demoJson);
if (!validated.ok) throw new Error('demo pack invalid');
const demo: Pack = validated.pack;
const costFromPack = (id: string): number => demo.probes.find((p) => p.id === id)?.costBits ?? Infinity;

interface Run {
  probes: string[];
  bits: number;
  history: GatedHistory[number][];
  stop: string;
  candidates: string[];
}

/** Plays the planner against a ground-truth cause. `pickIndex(probeId, n)` chooses among its consistent answers. */
function play(pack: Pack, truth: string, pickIndex: (probeId: string, n: number) => number): Run {
  const cause = pack.causes.find((c) => c.id === truth);
  if (cause === undefined) throw new Error(`no cause ${truth}`);
  let candidates = initialCandidates(pack);
  const run: Run = { probes: [], bits: 0, history: [], stop: '', candidates };
  for (;;) {
    const step = nextProbe(pack, candidates, run.probes, DEFAULT_TICKET_BUDGET_BITS - run.bits, costFromPack);
    if (step.kind === 'stop') {
      run.stop = step.reason;
      break;
    }
    const answers = cause.expect[step.probeId] ?? [];
    const answer = answers[pickIndex(step.probeId, answers.length) % Math.max(answers.length, 1)] as AnswerValue;
    const probe = pack.probes.find((p) => p.id === step.probeId);
    run.probes.push(step.probeId);
    run.bits += costFromPack(step.probeId);
    run.history.push({ probeId: step.probeId, probeText: probe?.text ?? '', answer });
    candidates = narrow(pack, candidates, step.probeId, answer);
  }
  run.candidates = candidates;
  return run;
}

describe('AT-14 core: the demo pack, provider none', () => {
  for (const cause of demo.causes) {
    it(`finds ${cause.id} in under 10 probes and 16 bits, citing answers`, () => {
      const run = play(demo, cause.id, () => 0);
      expect(run.candidates).toEqual([cause.id]);
      expect(run.probes.length).toBeLessThan(10);
      expect(run.bits).toBeLessThan(16);
      const d = diagnose(demo, initialCandidates(demo), run.history);
      expect(d).toMatchObject({ kind: 'cause', cause: cause.id });
      if (d.kind === 'cause') {
        expect(d.citations.length).toBeGreaterThan(0);
        for (const id of d.citations) expect(run.probes).toContain(id);
      }
    });

    it(`finds ${cause.id} whichever consistent answers the data gives`, async () => {
      await fc.assert(
        fc.property(fc.array(fc.nat(), { minLength: 8, maxLength: 8 }), (picks) => {
          const order = demo.probes.map((p) => p.id);
          const run = play(demo, cause.id, (probeId, n) => (picks[order.indexOf(probeId)] ?? 0) % Math.max(n, 1));
          expect(run.candidates).toEqual([cause.id]);
          expect(run.probes.length).toBeLessThan(10);
          expect(run.bits).toBeLessThan(16);
        }),
      );
    });
  }

  it('is deterministic', () => {
    const a = nextProbe(demo, initialCandidates(demo), [], 16, costFromPack);
    const b = nextProbe(demo, initialCandidates(demo), [], 16, costFromPack);
    expect(a).toEqual(b);
  });

  it('asks free probes before the Secret one, and never needs the Secret one here', () => {
    for (const cause of demo.causes) {
      expect(play(demo, cause.id, () => 0).probes).not.toContain('pb.cookie-unchanged');
    }
  });

  it('reports undetermined when the answers fit no known cause', () => {
    // Server errors (no 401s) together with a missing refresh error and 5xx at zero: no cause allows that.
    const history: GatedHistory = [
      { probeId: 'pb.count-401', probeText: '', answer: 0 },
      { probeId: 'pb.count-5xx', probeText: '', answer: 0 },
    ];
    const d = diagnose(demo, initialCandidates(demo), history);
    expect(d).toEqual({ kind: 'undetermined', remaining: [], citations: ['pb.count-401', 'pb.count-5xx'] });
  });
});

/** A pack over causes c0..c(n-1): `answers[probe][i]` is cause i's consistent answers for that probe. */
function mini(costs: Record<string, number>, answers: Record<string, number[][]>): Pack {
  const probeIds = Object.keys(answers);
  const n = answers[probeIds[0] as string]?.length ?? 0;
  return {
    id: 'pk.test/1',
    product: 't',
    schema: 's',
    symptom: 't',
    causes: Array.from({ length: n }, (_, i) => ({
      id: `c${i}`,
      title: `c${i}`,
      expect: Object.fromEntries(probeIds.map((p) => [p, answers[p]?.[i] ?? []])),
    })),
    probes: probeIds.map((id) => ({
      id,
      text: id,
      label: (costs[id] ?? 0) > 0 ? 'secret' : 'public',
      costBits: costs[id] ?? 0,
    })),
  };
}

describe('nextProbe scoring and stops', () => {
  const four = ['c0', 'c1', 'c2', 'c3'];
  const costOf = (costs: Record<string, number>) => (id: string) => costs[id] ?? 0;

  it('tie on score: the lower cost wins over pack order', () => {
    // paid separates 4 pairs at cost 1 (score 4); free separates 1 pair at the 0.25 floor (score 4).
    const costs = { paid: 1, free: 0 };
    const pack = mini(costs, {
      paid: [[0], [0], [1], [1]],
      free: [[0], [1], [0, 1], [0, 1]],
    });
    expect(nextProbe(pack, four, [], 16, costOf(costs))).toEqual({ kind: 'ask', probeId: 'free' });
  });

  it('tie on score and cost: pack order wins', () => {
    const costs = { first: 0, second: 0 };
    const pack = mini(costs, { first: [[0], [1], [0, 1], [0, 1]], second: [[0], [1], [0, 1], [0, 1]] });
    expect(nextProbe(pack, four, [], 16, costOf(costs))).toEqual({ kind: 'ask', probeId: 'first' });
  });

  it('a paid probe wins when it separates enough more than a free one', () => {
    const costs = { paid: 1, free: 0 };
    const five = ['c0', 'c1', 'c2', 'c3', 'c4'];
    const pack = mini(costs, {
      free: [[0], [1], [0, 1], [0, 1], [0, 1]],
      paid: [[0], [0], [1], [1], [1]], // 6 pairs, score 6 against 4
    });
    expect(nextProbe(pack, five, [], 16, costOf(costs))).toEqual({ kind: 'ask', probeId: 'paid' });
  });

  it('counts only pairs among the remaining candidates', () => {
    const costs = { a: 0, b: 0 };
    const pack = mini(costs, { a: [[0], [1], [2], [2]], b: [[0], [0], [1], [2]] });
    // Among c2 and c3 only: a does not separate them, b does.
    expect(nextProbe(pack, ['c2', 'c3'], [], 16, costOf(costs))).toEqual({ kind: 'ask', probeId: 'b' });
  });

  it('skips used probes', () => {
    const costs = { a: 0, b: 0 };
    const pack = mini(costs, { a: [[0], [1]], b: [[0], [1]] });
    expect(nextProbe(pack, ['c0', 'c1'], ['a'], 16, costOf(costs))).toEqual({ kind: 'ask', probeId: 'b' });
  });

  it('stops: resolved, no candidates', () => {
    const costs = { a: 0 };
    const pack = mini(costs, { a: [[0], [1]] });
    expect(nextProbe(pack, ['c0'], [], 16, costOf(costs))).toEqual({ kind: 'stop', reason: 'resolved' });
    expect(nextProbe(pack, [], [], 16, costOf(costs))).toEqual({ kind: 'stop', reason: 'no-candidates' });
  });

  it('stops: nothing separates the candidates', () => {
    const costs = { a: 0 };
    const pack = mini(costs, { a: [[0, 1], [0, 1]] });
    expect(nextProbe(pack, ['c0', 'c1'], [], 16, costOf(costs))).toEqual({ kind: 'stop', reason: 'no-separating-probe' });
  });

  it('stops: a separating probe exists but costs more than the remaining budget', () => {
    const costs = { a: 2 };
    const pack = mini(costs, { a: [[0], [1]] });
    expect(nextProbe(pack, ['c0', 'c1'], [], 1, costOf(costs))).toEqual({ kind: 'stop', reason: 'budget' });
    expect(nextProbe(pack, ['c0', 'c1'], [], 2, costOf(costs))).toEqual({ kind: 'ask', probeId: 'a' });
  });

  it('stops at the probe limit', () => {
    const costs = { a: 0 };
    const pack = mini(costs, { a: [[0], [1]] });
    const used = Array.from({ length: AGENT_MAX_PROBES }, (_, i) => `x${i}`);
    expect(nextProbe(pack, ['c0', 'c1'], used, 16, costOf(costs))).toEqual({ kind: 'stop', reason: 'probe-limit' });
  });

  it('uses the injected cost, not the pack text', () => {
    const costs = { a: 0 };
    const pack = mini(costs, { a: [[0], [1]] });
    expect(nextProbe(pack, ['c0', 'c1'], [], 1, () => 3)).toEqual({ kind: 'stop', reason: 'budget' });
  });
});

describe('narrow', () => {
  it('keeps candidates consistent with the answer, in order', () => {
    expect(narrow(demo, initialCandidates(demo), 'pb.api-without-auth', true)).toEqual(['cz.no-credentials']);
    expect(narrow(demo, initialCandidates(demo), 'pb.api-without-auth', false)).toEqual([
      'cz.refresh-fails',
      'cz.old-cookie',
      'cz.clock-skew',
      'cz.server-errors',
    ]);
    expect(narrow(demo, ['cz.server-errors', 'cz.old-cookie'], 'pb.count-401', 2)).toEqual(['cz.old-cookie']);
  });

  it('keeps everyone when the pack says nothing about the probe', () => {
    expect(narrow(demo, initialCandidates(demo), 'pb.unknown', true)).toEqual(initialCandidates(demo));
  });
});

describe('diagnose', () => {
  const h = (probeId: string, answer: AnswerValue): GatedHistory[number] => ({ probeId, probeText: '', answer });

  it('names the one surviving cause and cites the answers that ruled out others', () => {
    const d: Diagnosis = diagnose(demo, initialCandidates(demo), [
      h('pb.count-401', 2),
      h('pb.cookie-unchanged', true), // rules out nobody: not cited
      h('pb.api-without-auth', true),
    ]);
    expect(d).toEqual({ kind: 'cause', cause: 'cz.no-credentials', citations: ['pb.count-401', 'pb.api-without-auth'] });
  });

  it('recomputes from the history, ignoring a stale candidate list', () => {
    const d = diagnose(demo, initialCandidates(demo), [h('pb.api-without-auth', true)]);
    expect(d).toMatchObject({ kind: 'cause', cause: 'cz.no-credentials' });
  });

  it('is undetermined while several causes remain, listing them', () => {
    const d = diagnose(demo, initialCandidates(demo), [h('pb.count-401', 1)]);
    expect(d).toEqual({
      kind: 'undetermined',
      remaining: ['cz.refresh-fails', 'cz.old-cookie', 'cz.clock-skew', 'cz.no-credentials'],
      citations: ['pb.count-401'],
    });
  });

  it('never names a cause without a cited answer', () => {
    expect(diagnose(demo, ['cz.old-cookie'], [])).toEqual({
      kind: 'undetermined',
      remaining: ['cz.old-cookie'],
      citations: [],
    });
  });

  it('cites a probe once even if asked twice', () => {
    const d = diagnose(demo, initialCandidates(demo), [h('pb.api-without-auth', true), h('pb.api-without-auth', true)]);
    expect(d).toMatchObject({ kind: 'cause', citations: ['pb.api-without-auth'] });
  });
});
