// Soundness tests for circuits/schedule_bound_staffed.circom (P1 item 3) on an 8-task / 16-edge instance (same template as
// the 64 / 128 production circuit). The P-12 style guard for the new circuit, grown from the draft's guard test. The file
// keeps the draft's name: renaming it removes lines that quote the fence markers, which the pre-commit guard (5) refuses.
// Run with `npm run test:circuits`; needs circom 2.2.3 (circuits/bin or CIRCOM_BIN) and the ptau file (Groth16 part).
//
// What is tested:
//  1. Valid witnesses pass: a staffed plan from packages/core with its list; one person doing two parallel tasks in turn;
//     a plan with nobody assigned, whose commitment is the parallel circuit's commitment.
//  2. Each new rule (group 6) and each changed rule (assignee committed, assignee range) rejects the input that breaks it,
//     and the failing assertion lies inside that group's PROTECTED fence.
//  3. Independent of the witness generator: flipping any single input signal in a valid witness breaks the R1CS.
//  4. One full Groth16 setup, proof and verification, with the public signal order checked.
//  5. On random plans with random damage, the circuit and `staffedWitnessProblems` (core) give the same yes or no.
// The commitment is computed with the production code (`commit(poseidonChain, ..., 'staffed')`), so these tests also pin
// that the backend's packing is the circuit's.
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { wasm as wasmTester, type WasmTester } from 'circom_tester';
import * as snarkjs from 'snarkjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { commit, planSchedule, planStaffed, staffedWitnessProblems, staffingWitness, type Edge, type Task } from '../../packages/core/src/index';
import { poseidonChain } from '../../packages/crypto/src/poseidon';

const N = 8;
const M = 16;
const SOURCE = 'circuits/schedule_bound_staffed.circom';
const CIRCUIT = 'test/circuits/schedule_staffed_8_16.circom';
const OUT = 'circuits/build/test-staffed-8-16';
const PTAU = 'circuits/ptau/powersOfTau28_hez_final_17.ptau';
// Relative paths on purpose: circom_tester builds an unquoted shell command, and the repository path has spaces.
const compileOptions = { include: ['node_modules', 'circuits'], output: OUT };

let compiled: WasmTester;
/** A witness calculator with no state left over from a previous failure. */
const fresh = () => wasmTester(CIRCUIT, { ...compileOptions, recompile: false });

beforeAll(async () => {
  const circomDir = process.env['CIRCOM_BIN'] ? process.env['CIRCOM_BIN'].replace(/[\\/][^\\/]*$/, '') : resolve('circuits/bin');
  process.env['PATH'] = circomDir + delimiter + (process.env['PATH'] ?? '');
  compiled = await wasmTester(CIRCUIT, { ...compileOptions, O: 2 });
});

interface Input {
  commitment: string; milestoneRef: string; milestoneIdx: number; boundDays: number;
  duration: number[]; active: number[]; assignee: number[];
  edgeFrom: number[]; edgeTo: number[]; edgeActive: number[]; finish: number[]; perm: number[]; salt: string;
}

const tasksOf = (x: Input): Task[] =>
  x.duration.map((d, i) => ({ idx: i, durationDays: d, assignee: x.assignee[i] ?? 0, active: x.active[i] === 1 ? 1 : 0 }));
const edgesOf = (x: Input): Edge[] =>
  x.edgeFrom.map((f, e) => ({ from: f, to: x.edgeTo[e] ?? 0, active: x.edgeActive[e] === 1 ? 1 : 0 }));

/** The production commitment for the staffed circuit (packages/core witness.ts with packages/crypto's Poseidon chain). */
const commitmentOf = (x: Input, circuit: 'parallel' | 'staffed' = 'staffed'): string =>
  commit(poseidonChain, BigInt(x.salt), BigInt(x.milestoneRef), x.milestoneIdx, tasksOf(x), edgesOf(x), circuit).toString();

/** The input with its commitment recomputed: a change the commitment cannot catch, so a later group must. */
const recommitted = (x: Input, over: Partial<Input>): Input => {
  const y = { ...structuredClone(x), ...over };
  return { ...y, commitment: commitmentOf(y) };
};

function inputOf(tasks: Task[], edges: Edge[], milestoneIdx: number, over: Partial<Input> = {}, bound?: number): Input {
  const plan = planStaffed(tasks, edges, milestoneIdx);
  if ('error' in plan) throw new Error(plan.error);
  return recommitted(
    {
      commitment: '0', milestoneRef: '12345', milestoneIdx, boundDays: bound ?? plan.milestoneFinish,
      duration: tasks.map((t) => t.durationDays), active: tasks.map((t) => t.active), assignee: tasks.map((t) => t.assignee),
      edgeFrom: edges.map((e) => e.from), edgeTo: edges.map((e) => e.to), edgeActive: edges.map((e) => e.active),
      finish: [...plan.finish], perm: [...staffingWitness(tasks, plan).perm], salt: '777',
    },
    over,
  );
}

const taskList = (durs: number[], who: number[], count: number): Task[] =>
  durs.map((d, i) => ({ idx: i, durationDays: d, assignee: who[i] ?? 0, active: i < count ? 1 : 0 }));
const edgeList = (pairs: [number, number][]): Edge[] =>
  Array.from({ length: M }, (_, e) => ({ from: pairs[e]?.[0] ?? 0, to: pairs[e]?.[1] ?? 0, active: e < pairs.length ? 1 : 0 }));

// Ann (1): tasks 0, 1, 4. Bob (2): tasks 2, 3. Task 5 is the milestone, nobody. Tasks 6 and 7 are padding.
const who = [1, 1, 2, 2, 1, 0, 0, 0];
const tasks = taskList([3, 2, 4, 1, 5, 2, 0, 0], who, 6);
const edges = edgeList([[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [1, 4], [2, 5], [4, 5], [0, 3], [3, 5]]);
const valid = inputOf(tasks, edges, 5);

// Two parallel 3-day tasks of one person feed the milestone: 4 days if people did not matter, 7 one at a time.
const tasks2 = taskList([3, 3, 1, 0, 0, 0, 0, 0], [1, 1], 3);
const edges2 = edgeList([[0, 2], [1, 2]]);
const valid2 = inputOf(tasks2, edges2, 2);
const precedence2 = planSchedule(tasks2, edges2, 2);
if ('error' in precedence2) throw new Error(precedence2.error);

/** The PROTECTED fence for a group in the circuit source, as [first line, last line]. */
function fence(group: number): [number, number] {
  let start = 0;
  let end = 0;
  readFileSync(SOURCE, 'utf8').split('\n').forEach((text, i) => {
    if (text.includes(`>>> PROTECTED P-12 group ${group}:`)) start = i + 1;
    if (new RegExp(`<<< PROTECTED P-12 group ${group}\\s*$`).test(text)) end = i + 1;
  });
  return [start, end];
}

/** Lines of the circuit that the failed assertion reports, or null when the witness was accepted. */
async function failedLines(input: Input): Promise<number[] | null> {
  try {
    await (await fresh()).calculateWitness(input, true);
    return null;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    expect(message).toContain('Assert Failed');
    return [...message.matchAll(/template ScheduleBoundStaffed_\d+ line: (\d+)/g)].map((m) => Number(m[1]));
  }
}

async function expectRejectedInGroup(input: Input, group: number) {
  const [start, end] = fence(group);
  const lines = await failedLines(input);
  expect(lines, 'witness was accepted').not.toBeNull();
  expect(lines?.length, 'no source line reported').toBeGreaterThan(0);
  for (const line of lines ?? []) {
    expect(line).toBeGreaterThanOrEqual(start);
    expect(line).toBeLessThanOrEqual(end);
  }
}

describe('staffed circuit: accepts', () => {
  it('has the six constraint groups fenced, in order', () => {
    const fences = [1, 2, 3, 4, 5, 6].map(fence);
    fences.forEach(([start, end]) => expect(end).toBeGreaterThan(start));
    fences.slice(1).forEach(([start], i) => expect(start).toBeGreaterThan(fences[i]?.[1] ?? 0));
  });
  it('accepts a staffed plan and its list (R1CS too)', async () => {
    await compiled.checkConstraints(await compiled.calculateWitness(valid, true));
  });
  it('accepts one person doing two parallel tasks one after the other (7 days, not 4)', async () => {
    expect(valid2.boundDays).toBe(7);
    expect(await failedLines(valid2)).toBeNull();
  });
  it('accepts parallel tasks when nobody is assigned, under the parallel circuit commitment', async () => {
    const free = taskList([3, 3, 1, 0, 0, 0, 0, 0], [], 3);
    const base = planSchedule(free, edges2, 2);
    if ('error' in base) throw new Error(base.error);
    const x = inputOf(free, edges2, 2, { finish: [...base.finish] }, 4);
    expect(x.commitment).toBe(commitmentOf(x, 'parallel'));
    expect(await failedLines(x)).toBeNull();
  });
});

describe('staffed circuit: group 6, one person one task at a time', () => {
  const annsOrder = valid.perm.filter((i) => who[i] === 1);
  const outOfOrder = [...valid.perm];
  const [a, b] = [outOfOrder.indexOf(annsOrder[0] ?? 0), outOfOrder.indexOf(annsOrder[1] ?? 0)];
  [outOfOrder[a], outOfOrder[b]] = [outOfOrder[b] ?? 0, outOfOrder[a] ?? 0];
  // Ann's second task (1, 3 days) starts one day before her first (0, 3 days) ends; every edge still holds.
  const overlap = valid2.finish.map((f, i) => (i === 1 ? (valid2.finish[0] ?? 0) + 3 - 1 : f));
  const cases: [string, Input][] = [
    ['precedence-only finish times for one person with parallel tasks, bound 4', inputOf(tasks2, edges2, 2, { finish: [...precedence2.finish] }, 4)],
    ["one person's two tasks overlapping by one day", inputOf(tasks2, edges2, 2, { finish: overlap })],
    ['perm repeats a task', inputOf(tasks, edges, 5, { perm: [0, 0, 1, 2, 3, 4, 5, 6] })],
    ['perm names a task out of range', inputOf(tasks, edges, 5, { perm: [...valid.perm.slice(0, 7), 8] })],
    ['people listed in falling order', inputOf(tasks, edges, 5, { perm: [...valid.perm].reverse() })],
    ["one person's tasks listed out of time order", inputOf(tasks, edges, 5, { perm: outOfOrder })],
  ];
  for (const [name, input] of cases) it(`rejects: ${name}`, () => expectRejectedInGroup(input, 6));
});

describe('staffed circuit: the changed groups and the bound', () => {
  it('rejects: assignee changed after committing (group 1)', () => expectRejectedInGroup({ ...valid, assignee: [1, 1, 2, 2, 2, 0, 0, 0] }, 1));
  it('rejects: a person removed after committing, to escape the staffing rule (group 1)', () =>
    expectRejectedInGroup(
      { ...valid2, assignee: [1, 0, 0, 0, 0, 0, 0, 0], perm: [1, 2, 3, 4, 5, 6, 7, 0], finish: [...precedence2.finish], boundDays: 4 },
      1,
    ));
  it('rejects: assignee 128 does not fit 7 bits (group 2)', () =>
    expectRejectedInGroup(recommitted(valid, { assignee: [1, 1, 128, 2, 1, 0, 0, 0] }), 2));
  it('rejects: bound one day short (group 4)', () => expectRejectedInGroup({ ...valid, boundDays: valid.boundDays - 1 }, 4));
  it('rejects: the staffed 7 days claimed as 6 (group 4)', () => expectRejectedInGroup({ ...valid2, boundDays: 6 }, 4));
});

describe('staffed circuit: R1CS, independent of the witness generator', () => {
  it('rejects the flip of any single input signal in a valid witness', async () => {
    const witness = await compiled.calculateWitness(valid, true);
    await compiled.loadSymbols();
    const names = [
      'commitment', 'milestoneRef', 'milestoneIdx', 'boundDays', 'salt',
      ...Array.from({ length: N }, (_, i) => [`duration[${i}]`, `active[${i}]`, `assignee[${i}]`, `finish[${i}]`, `perm[${i}]`]).flat(),
      ...Array.from({ length: M }, (_, e) => [`edgeFrom[${e}]`, `edgeTo[${e}]`, `edgeActive[${e}]`]).flat(),
    ];
    expect(names).toHaveLength(5 + 5 * N + 3 * M);
    // --O2 removes one input from the R1CS: the last row of the list is fixed by the others (each task is used exactly
    // once), so perm[N-1] is a linear function of the other rows' bits and has no witness slot. The list's rules are
    // still in the R1CS through those bits; nothing the verifier relies on is left out.
    const removed = names.filter((name) => compiled.symbols?.[`main.${name}`]?.varIdx === -1);
    expect(removed).toEqual([`perm[${N - 1}]`]);
    for (const name of names.filter((n) => !removed.includes(n))) {
      const idx = compiled.symbols?.[`main.${name}`]?.varIdx;
      expect(idx, `symbol main.${name}`).toBeGreaterThan(0);
      const tampered = [...witness];
      tampered[idx ?? 0] = (tampered[idx ?? 0] ?? 0n) + 1n;
      await expect(compiled.checkConstraints(tampered), `flip of ${name}`).rejects.toThrow("Constraint doesn't match");
    }
  });

  it('puts the public inputs first, in the order commitment, milestoneRef, milestoneIdx, boundDays', async () => {
    const witness = await compiled.calculateWitness(valid, true);
    expect(witness.slice(0, 5).map(String)).toEqual(['1', valid.commitment, valid.milestoneRef, String(valid.milestoneIdx), String(valid.boundDays)]);
  });
});

describe('staffed circuit: Groth16 (development setup, small instance)', () => {
  it('proves and verifies, and rejects tampered public signals', async () => {
    if (!existsSync(PTAU)) throw new Error(`Missing ${PTAU}. See the header of scripts/build-circuits.mjs.`);
    const r1cs = `${OUT}/schedule_staffed_8_16.r1cs`;
    const wasm = `${OUT}/schedule_staffed_8_16_js/schedule_staffed_8_16.wasm`;
    const zkey0 = `${OUT}/schedule_staffed_8_16_0.zkey`;
    const zkey = `${OUT}/schedule_staffed_8_16.zkey`;
    await snarkjs.zKey.newZKey(r1cs, PTAU, zkey0);
    await snarkjs.zKey.contribute(zkey0, zkey, 'veil test setup', 'test entropy, not secret');
    const vkey = await snarkjs.zKey.exportVerificationKey(zkey);

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(valid2, wasm, zkey);
    expect(publicSignals).toEqual([valid2.commitment, valid2.milestoneRef, String(valid2.milestoneIdx), '7']);
    expect(await snarkjs.groth16.verify(vkey, publicSignals, proof)).toBe(true);
    for (let k = 0; k < publicSignals.length; k++) {
      const tampered = publicSignals.map((s, i) => (i === k ? (BigInt(s) + 1n).toString() : s));
      expect(await snarkjs.groth16.verify(vkey, tampered, proof), `public signal ${k}`).toBe(false);
    }
    // No proof exists for the parallel figure of a staffed plan: the prover cannot even build a witness.
    await expect(snarkjs.groth16.fullProve({ ...valid2, finish: [...precedence2.finish], boundDays: 4 }, wasm, zkey)).rejects.toThrow();
  });
});

describe('staffed circuit and core agree', () => {
  it('gives the same answer as staffedWitnessProblems on random plans with random damage', async () => {
    let seed = 20261217;
    const rnd = (n: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    let accepted = 0;
    let rejected = 0;
    for (let run = 0; run < 60; run++) {
      const n = 3 + rnd(5);
      const ts = Array.from({ length: N }, (_, i): Task => ({ idx: i, durationDays: i < n ? rnd(6) : 0, assignee: i < n ? rnd(3) : 0, active: i < n ? 1 : 0 }));
      const pairs: [number, number][] = [];
      for (let k = 0; k < rnd(9); k++) {
        const p = rnd(n);
        const q = rnd(n);
        if (p < q && !pairs.some(([x, y]) => x === p && y === q)) pairs.push([p, q]);
      }
      const es = edgeList(pairs);
      const x = inputOf(ts, es, n - 1);
      const damage = rnd(7);
      if (damage === 1) x.finish[rnd(N)] = Math.max(0, (x.finish[rnd(N)] ?? 0) + rnd(5) - 2);
      if (damage === 2) { const p = rnd(N); const q = rnd(N); [x.perm[p], x.perm[q]] = [x.perm[q] ?? 0, x.perm[p] ?? 0]; }
      if (damage === 3) x.boundDays = Math.max(0, x.boundDays - 1 - rnd(2));
      if (damage === 4) x.finish = x.finish.map((f, i) => (ts[i]?.active === 1 ? f + rnd(2) : f));
      if (damage === 5) x.perm[rnd(N)] = rnd(N);
      const reference = staffedWitnessProblems({ tasks: ts, edges: es, milestoneIdx: n - 1, boundDays: x.boundDays, finish: x.finish, perm: x.perm }).length === 0;
      const circuit = (await failedLines(x)) === null;
      expect(circuit, `run ${run} damage ${damage}`).toBe(reference);
      if (circuit) accepted++; else rejected++;
    }
    expect(accepted).toBeGreaterThan(10);
    expect(rejected).toBeGreaterThan(10);
  });
});
