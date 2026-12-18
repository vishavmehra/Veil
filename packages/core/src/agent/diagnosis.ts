// AT-14: every statement the agent makes cites the released answers it rests on.
import type { GatedHistory, Pack } from './packs';
import { consistent } from './packs';
import { narrow } from './planner';

export type Diagnosis =
  | { kind: 'cause'; cause: string; citations: string[] }
  | { kind: 'undetermined'; remaining: string[]; citations: string[] };

/**
 * Re-applies the whole history to `candidates`, so the result never rests on an answer it does not cite.
 * `citations` are the probes whose answer ruled out at least one cause of the pack (in history order, once each).
 * One survivor with no citation is not a diagnosis: nothing was learned, so it is reported as undetermined.
 * Zero or several survivors are undetermined with the survivors listed (zero: none of the known causes fits).
 */
export function diagnose(pack: Pack, candidates: readonly string[], history: GatedHistory): Diagnosis {
  let remaining = [...candidates];
  const citations: string[] = [];
  for (const { probeId, answer } of history) {
    remaining = narrow(pack, remaining, probeId, answer);
    const informative = pack.causes.some((c) => !consistent(c, probeId, answer));
    if (informative && !citations.includes(probeId)) citations.push(probeId);
  }
  const [only] = remaining;
  if (remaining.length === 1 && only !== undefined && citations.length > 0) {
    return { kind: 'cause', cause: only, citations };
  }
  return { kind: 'undetermined', remaining, citations };
}
