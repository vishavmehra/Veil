// End-to-end: core schedule planner + witness builder + crypto Poseidon chain produce a witness the
// production circuit (64/128) accepts, and the proof verifies against the committed vkey.json.
// Needs `npm run build:circuits` artefacts in circuits/build (git-ignored except vkey.json).
import { describe, expect, it } from 'vitest';
import * as snarkjs from 'snarkjs';
import { buildGraph, planSchedule, pickBound, buildWitness, commit, LADDER_DAYS } from '../../packages/core/src/index';
import { poseidonChain, sha248 } from '../../packages/crypto/src/index';
import vkey from '../../circuits/build/vkey.json';

describe('schedule witness → circuit', () => {
  it('proves and verifies a bound for a small task graph padded to 64/128', async () => {
    const issues = [
      { key: 'SUP-1', remainingDays: 3, blocks: ['SUP-2'] },
      { key: 'SUP-2', remainingDays: 5, blocks: ['SUP-4'] },
      { key: 'SUP-3', remainingDays: null, blocks: ['SUP-4'] },
      { key: 'SUP-4', remainingDays: 2, blocks: [] },
    ];
    const g = buildGraph(issues, 'SUP-4');
    if ('error' in g) throw new Error(g.error);
    const plan = planSchedule(g.tasks, g.edges, g.milestoneIdx);
    if ('error' in plan) throw new Error(plan.error);
    const bound = pickBound(plan.finish[g.milestoneIdx]!, LADDER_DAYS);
    expect(bound).not.toBe('beyond');
    const salt = 123456789n;
    const milestoneRef = sha248('SUP-4');
    const commitment = commit(poseidonChain, salt, milestoneRef, g.milestoneIdx, g.tasks, g.edges);
    const input = buildWitness({ id: 'snap-1', logSeq: 0, tasks: g.tasks, edges: g.edges, milestoneIdx: g.milestoneIdx, commitment: commitment.toString() }, plan.finish, salt, milestoneRef, bound as number);
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input,
      'circuits/build/schedule_bound.wasm',
      'circuits/build/schedule_bound_final.zkey',
    );
    expect(publicSignals[0]).toBe(commitment.toString());
    expect(await snarkjs.groth16.verify(vkey, publicSignals, proof)).toBe(true);
  }, 120_000);
});
