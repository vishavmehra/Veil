// The supplier's side of a verified date (flow.md §6, D-31, D-34): snapshot -> plan -> prove in the browser ->
// commit the snapshot leaf -> submit. Pure orchestration over `invoke` and an injected prover, so it runs the same in
// a test. The plan (tasks, estimates, people) is read by this browser and goes only into the prover; what is sent is
// the proof, the public values and the commitment (I-1 does not apply to the supplier's own plan, but nothing about
// it is sent either).
import { boundPlan, boundWitness, commit, featureOfMessage, LADDER_DAYS, pickBound } from '@veil/core';
import type { BoundProof, OrgId, PlanError, ScheduleSnapshot } from '@veil/core';
import type { Invoke } from './bridge';
import type { ProveFn } from './prover';

export type FlowStep = 'snapshot' | 'planning' | 'proving' | 'submitting';

export type FlowResult =
  | { kind: 'sent'; boundDays: number }
  // The plan still fits the step this site already sent: nothing is sent (design-doc §12.3, flow §6.1).
  | { kind: 'unchanged'; boundDays: number }
  | { kind: 'beyond' }
  | { kind: 'plan-error'; error: PlanError }
  // The backend refused a paid feature (P2 billing; the backend decides, the screen shows the paid-plan notice).
  | { kind: 'locked' }
  | { kind: 'failed' };

/**
 * A field element as the backend sends it. VERIFY IN FORGE: the docs do not say whether `salt` and `milestoneRef` in
 * `schedule.snapshot` are decimal or hex. A `0x` prefix means hex; otherwise decimal, like every other field element.
 */
export function fieldElement(text: string): bigint {
  return BigInt(text);
}

/** What this site last sent this partner for the milestone (`partner.list` `sentBounds`), so a re-check can tell "unchanged". */
export interface LastSent {
  snapshotId: string;
  days: number;
}

/**
 * Run the whole flow. `onStep` is called as each named step starts, for the screen's progress line.
 *
 * This is also the browser half of the daily check (flow §6.1). The scheduled trigger marks a sent bound "refresh due"
 * when the plan moved; the Schedule tab and the demo's "run the check now" button both call this with `last` set. If the
 * plan still fits the step in `last`, the backend is told (`schedule.refresh`), nothing is proved and nothing is sent.
 * Otherwise it proves and sends, like a first date. With no `last` (a first answer, or a request asked again) it always sends.
 */
export async function sendVerifiedDate(
  invoke: Invoke,
  prove: ProveFn,
  partner: OrgId,
  milestone: string,
  onStep: (step: FlowStep) => void = () => undefined,
  last?: LastSent,
): Promise<FlowResult> {
  try {
    onStep('snapshot');
    const snap = await invoke('schedule.snapshot', { milestone });

    // P1 item 3: plan, commit and prove for the circuit the backend committed this plan for (precedence only, or staffed).
    const circuit = snap.circuit ?? 'parallel';
    onStep('planning');
    const plan = boundPlan(circuit, snap.tasks, snap.edges, snap.milestoneIdx);
    if ('error' in plan) return { kind: 'plan-error', error: plan.error };
    const bound = pickBound(plan.finish[snap.milestoneIdx] ?? 0, LADDER_DAYS);
    if (bound === 'beyond') return { kind: 'beyond' };
    if (last !== undefined && last.days === bound) {
      await invoke('schedule.refresh', { snapshotId: last.snapshotId, unchanged: true });
      return { kind: 'unchanged', boundDays: bound };
    }

    // The Poseidon constants are the largest code in the Veil page. A check that sends nothing (above) never loads them;
    // a send loads them here, just before the commitment, so opening the Schedule tab costs nothing for them.
    const { poseidonChain } = await import('./poseidon-lazy');
    const salt = fieldElement(snap.salt);
    const milestoneRef = fieldElement(snap.milestoneRef);
    const commitment = commit(poseidonChain, salt, milestoneRef, snap.milestoneIdx, snap.tasks, snap.edges, circuit).toString();
    const snapshot: ScheduleSnapshot = {
      id: snap.snapshotId,
      milestoneIdx: snap.milestoneIdx,
      tasks: snap.tasks,
      edges: snap.edges,
      commitment,
      logSeq: 0, // not known yet; the backend assigns it when the leaf is appended
    };

    onStep('proving');
    const witness = boundWitness(circuit, snapshot, plan, salt, milestoneRef, bound);
    const proved = await prove({ ...witness });
    if (proved.verifiedHere === false) throw new Error('the proof did not verify in this browser');
    if (!proved.publicSignals.includes(commitment) || !proved.publicSignals.includes(String(bound))) {
      throw new Error('the proof does not carry this commitment and bound');
    }

    onStep('submitting');
    const { head, inclusion } = await invoke('schedule.commit', { snapshotId: snap.snapshotId });
    const proof: BoundProof = {
      id: `bound:${snap.snapshotId}`,
      circuitId: proved.circuitId,
      head,
      snapshotLeaf: inclusion,
      commitment,
      boundDays: bound,
      proof: proved.proof,
      publicSignals: proved.publicSignals,
    };
    await invoke('schedule.submit', { partner, proof });
    return { kind: 'sent', boundDays: bound };
  } catch (e) {
    // The reason only (a backend or prover message), never the plan: the screen shows one fixed sentence (I-1).
    const reason = e instanceof Error ? e.message : String(e);
    console.warn('veil: schedule flow failed:', reason);
    return featureOfMessage(reason) === 'commitments' ? { kind: 'locked' } : { kind: 'failed' };
  }
}
