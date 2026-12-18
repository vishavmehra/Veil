// The supplier's flow for a verified date, with the bridge and the prover mocked. Checks the order of the steps,
// the commitment and the bound, and that what is submitted holds no task, estimate or edge.
import { describe, expect, it } from 'vitest';
import { buildGraph, commit } from '@veil/core';
import type { Head, InclusionProof } from '@veil/core';
import { poseidonChain } from '@veil/crypto';
import type { Invoke } from '../../static/shared/bridge';
import type { ProveFn } from '../../static/shared/prover';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const head: Head = { org: PARTNER, size: 3, root: '123', at: '2026-12-18T09:00:00Z', sig: 'ab' };
const inclusion: InclusionProof = { seq: 2, size: 3, path: ['1', '2'] };

function setup(issues: Parameters<typeof buildGraph>[0]) {
  const graph = buildGraph(issues, 'FIX-3');
  if ('error' in graph) throw new Error(graph.error);
  const calls: { name: string; request: unknown }[] = [];
  const snapshot = { ...graph, snapshotId: 'snap1', salt: '4242', milestoneRef: '777' };
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'schedule.snapshot') return Promise.resolve(snapshot as never);
    if (name === 'schedule.commit') return Promise.resolve({ head, inclusion } as never);
    return Promise.resolve({ ok: true } as never);
  };
  const commitment = commit(poseidonChain, 4242n, 777n, graph.milestoneIdx, graph.tasks, graph.edges).toString();
  return { invoke, calls, commitment };
}

const plan = [
  { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-2'] },
  { key: 'FIX-2', remainingDays: 4, blocks: ['FIX-3'] },
  { key: 'FIX-3', remainingDays: 0, blocks: [] },
];

describe('sendVerifiedDate', () => {
  it('plans, proves, commits and submits the smallest ladder step that fits', async () => {
    const { invoke, calls, commitment } = setup(plan);
    const steps: string[] = [];
    let proveInput: Record<string, unknown> | undefined;
    const prove: ProveFn = (input) => {
      proveInput = input;
      return Promise.resolve({ proof: { pi: 1 }, publicSignals: [commitment, '777', '2', '7'], circuitId: 'c'.repeat(64), verifiedHere: true, ms: 5 });
    };

    const result = await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3', (s) => steps.push(s));
    expect(result).toEqual({ kind: 'sent', boundDays: 7 }); // 3 + 4 days on the longest path
    expect(steps).toEqual(['snapshot', 'planning', 'proving', 'submitting']);
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot', 'schedule.commit', 'schedule.submit']);
    expect(proveInput).toMatchObject({ commitment, milestoneRef: '777', boundDays: '7', salt: '4242' });

    const submitted = calls[2]?.request as { partner: string; proof: Record<string, unknown> };
    expect(submitted.partner).toBe(PARTNER);
    expect(submitted.proof).toMatchObject({ commitment, boundDays: 7, circuitId: 'c'.repeat(64), head, snapshotLeaf: inclusion });
    // The plan stays here: no task list, durations, edges or salt in what is sent.
    const wire = JSON.stringify(submitted);
    for (const secret of ['duration', 'edgeFrom', 'tasks', 'edges', '"salt"', 'FIX-1']) expect(wire).not.toContain(secret);
  });

  it('does not touch the log or send anything when the plan is beyond the top step', async () => {
    const { invoke, calls } = setup([
      { key: 'FIX-1', remainingDays: 60, blocks: ['FIX-3'] },
      { key: 'FIX-3', remainingDays: 0, blocks: [] },
    ]);
    const prove: ProveFn = () => Promise.reject(new Error('must not be called'));
    expect(await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3')).toEqual({ kind: 'beyond' });
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot']);
  });

  it('names a cycle and sends nothing', async () => {
    const { invoke, calls } = setup([
      { key: 'FIX-1', remainingDays: 1, blocks: ['FIX-3'] },
      { key: 'FIX-3', remainingDays: 1, blocks: ['FIX-1'] },
    ]);
    const prove: ProveFn = () => Promise.reject(new Error('must not be called'));
    expect(await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3')).toEqual({ kind: 'plan-error', error: 'cycle' });
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot']);
  });

  it('fails closed when the proof does not verify here, or its public values do not match', async () => {
    const { invoke, calls, commitment } = setup(plan);
    const bad: ProveFn = () => Promise.resolve({ proof: {}, publicSignals: [commitment, '7'], circuitId: 'c', verifiedHere: false, ms: 1 });
    expect(await sendVerifiedDate(invoke, bad, PARTNER, 'FIX-3')).toEqual({ kind: 'failed' });
    const wrong: ProveFn = () => Promise.resolve({ proof: {}, publicSignals: ['1', '2'], circuitId: 'c', verifiedHere: true, ms: 1 });
    expect(await sendVerifiedDate(invoke, wrong, PARTNER, 'FIX-3')).toEqual({ kind: 'failed' });
    expect(calls.some((c) => c.name === 'schedule.submit' || c.name === 'schedule.commit')).toBe(false);
  });
});

// P1 item 3: when the backend committed the plan for the staffed circuit, the browser plans with people counted, commits the
// same way, and gives the prover the person on each task and the task list. None of it is sent.
describe('sendVerifiedDate with the staffed circuit', () => {
  it('proves the staffed step for a plan committed for the staffed circuit', async () => {
    const graph = buildGraph(
      [
        { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
        { key: 'FIX-2', remainingDays: 3, blocks: ['FIX-3'], assignee: 'ann' },
        { key: 'FIX-3', remainingDays: 1, blocks: [] },
      ],
      'FIX-3',
    );
    if ('error' in graph) throw new Error(graph.error);
    const calls: { name: string; request: unknown }[] = [];
    const invoke: Invoke = (name, request) => {
      calls.push({ name, request });
      if (name === 'schedule.snapshot')
        return Promise.resolve({ ...graph, snapshotId: 'snap1', salt: '4242', milestoneRef: '777', circuit: 'staffed' } as never);
      if (name === 'schedule.commit') return Promise.resolve({ head, inclusion } as never);
      return Promise.resolve({ ok: true } as never);
    };
    const commitment = commit(poseidonChain, 4242n, 777n, graph.milestoneIdx, graph.tasks, graph.edges, 'staffed').toString();
    expect(commitment).not.toBe(commit(poseidonChain, 4242n, 777n, graph.milestoneIdx, graph.tasks, graph.edges).toString());
    let proveInput: Record<string, unknown> | undefined;
    const prove: ProveFn = (input) => {
      proveInput = input;
      return Promise.resolve({ proof: { pi: 1 }, publicSignals: [commitment, '777', '0', '7'], circuitId: 'e'.repeat(64), verifiedHere: true, ms: 5 });
    };

    // Ann does FIX-1 and FIX-2 one after the other: 3 + 3 + 1 = 7 days (4 if people were not counted, rung 5).
    expect(await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3')).toEqual({ kind: 'sent', boundDays: 7 });
    expect(proveInput).toMatchObject({ commitment, boundDays: '7' });
    expect(proveInput?.['assignee']).toEqual(graph.tasks.map((t) => String(t.assignee)));
    expect(proveInput?.['perm']).toHaveLength(graph.tasks.length);
    const wire = JSON.stringify(calls.find((c) => c.name === 'schedule.submit')?.request);
    for (const secret of ['assignee', 'perm', 'duration', 'FIX-1']) expect(wire).not.toContain(secret);
  });
});
