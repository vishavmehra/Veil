// technical-doc §5.13 and D-21: the deterministic planner. It reads only the pack, the answers so far and the
// budget. It never sees a file, and it needs no model. Same inputs, same probe.
import { AGENT_FREE_COST_FLOOR, AGENT_MAX_PROBES, AGENT_MIN_SEPARATION } from '../config';
import type { AnswerValue } from '../types/answer';
import { consistent, separates } from './packs';
import type { Pack, PackCause } from './packs';

export type StopReason =
  | 'no-candidates' // the answers rule out every known cause
  | 'resolved' // one candidate left
  | 'no-separating-probe' // candidates remain and no unused probe tells any two apart
  | 'budget' // a probe would separate, but none fits the remaining bits
  | 'probe-limit'; // AGENT_MAX_PROBES reached

export type NextProbe = { kind: 'ask'; probeId: string } | { kind: 'stop'; reason: StopReason };

/** All cause ids, in pack order: the planner's starting candidates. */
export const initialCandidates = (pack: Pack): string[] => pack.causes.map((c) => c.id);

function pick(pack: Pack, ids: readonly string[]): PackCause[] {
  const set = new Set(ids);
  return pack.causes.filter((c) => set.has(c.id));
}

/** Candidate pairs the probe is certain to tell apart, whatever the answer. */
function separatedPairs(causes: readonly PackCause[], probeId: string): number {
  let n = 0;
  causes.forEach((a, i) => {
    for (const b of causes.slice(i + 1)) if (separates(a, b, probeId)) n++;
  });
  return n;
}

/**
 * Asks the unused, affordable probe with the highest (separated pairs / max(cost, floor)). Ties: lower cost, then
 * pack order. A probe must separate at least AGENT_MIN_SEPARATION pairs. `costOf` is the gate's cost for the probe
 * (bits), so the planner never invents a price.
 */
export function nextProbe(
  pack: Pack,
  candidates: readonly string[],
  used: readonly string[],
  remainingBits: number,
  costOf: (probeId: string) => number,
): NextProbe {
  if (candidates.length === 0) return { kind: 'stop', reason: 'no-candidates' };
  if (candidates.length === 1) return { kind: 'stop', reason: 'resolved' };
  if (used.length >= AGENT_MAX_PROBES) return { kind: 'stop', reason: 'probe-limit' };

  const causes = pick(pack, candidates);
  const usedSet = new Set(used);
  let best: { probeId: string; pairs: number; cost: number; denom: number } | undefined;
  let separatingExists = false;

  for (const probe of pack.probes) {
    if (usedSet.has(probe.id)) continue;
    const pairs = separatedPairs(causes, probe.id);
    if (pairs < AGENT_MIN_SEPARATION) continue;
    separatingExists = true;
    const cost = costOf(probe.id);
    if (cost > remainingBits) continue;
    const denom = Math.max(cost, AGENT_FREE_COST_FLOOR);
    // Compare pairs/denom without dividing, so equal scores are exactly equal.
    const better =
      best === undefined ||
      pairs * best.denom > best.pairs * denom ||
      (pairs * best.denom === best.pairs * denom && cost < best.cost);
    if (better) best = { probeId: probe.id, pairs, cost, denom };
  }

  if (best !== undefined) return { kind: 'ask', probeId: best.probeId };
  return { kind: 'stop', reason: separatingExists ? 'budget' : 'no-separating-probe' };
}

/** Keeps the candidates whose consistent answers include the one observed. Order is preserved. */
export function narrow(pack: Pack, candidates: readonly string[], probeId: string, answer: AnswerValue): string[] {
  const keep = new Set(pick(pack, candidates).filter((c) => consistent(c, probeId, answer)).map((c) => c.id));
  return candidates.filter((id) => keep.has(id));
}
