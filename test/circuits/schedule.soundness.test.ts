// P-12 guard: docs/constraints.md §3, technical-doc §5.10, decision D-31.
// Soundness tests for circuits/schedule_bound.circom on an 8-task / 16-edge instance (same template as the
// 64 / 128 production circuit). Run with `npm run test:circuits`; needs circom 2.2.3 (circuits/bin or CIRCOM_BIN)
// and circuits/ptau/powersOfTau28_hez_final_17.ptau (see scripts/build-circuits.mjs).
//
// What is tested:
//  1. A valid witness passes (witness generation and the R1CS check).
//  2. For each of the five constraint groups, inputs that violate only that group are rejected, and the failing
//     assertion lies inside that group's PROTECTED fence in schedule_bound.circom.
//  3. Independent of the witness generator: flipping any single input signal in a valid witness breaks the R1CS,
//     so no input (public or private) is left unconstrained.
//  4. One full Groth16 setup, proof and verification, with the public signal order checked.
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { wasm as wasmTester, type WasmTester } from 'circom_tester';
import * as snarkjs from 'snarkjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { N_EDGES, N_TASKS, recommitted, validInput, type ScheduleInput } from './schedule.fixture';

const SOURCE = 'circuits/schedule_bound.circom';
const CIRCUIT = 'test/circuits/schedule_8_16.circom';
const OUT = 'circuits/build/test-8-16';
const PTAU = 'circuits/ptau/powersOfTau28_hez_final_17.ptau';
// Relative paths on purpose: circom_tester builds an unquoted shell command, and the repository path has spaces.
const compileOptions = { include: ['node_modules'], output: OUT };

let compiled: WasmTester;
/** A witness calculator with no state left over from a previous failure. */
const fresh = () => wasmTester(CIRCUIT, { ...compileOptions, recompile: false });

beforeAll(async () => {
  if (!existsSync(PTAU)) throw new Error(`Missing ${PTAU}. See the header of scripts/build-circuits.mjs.`);
  const circomDir = process.env['CIRCOM_BIN']
    ? process.env['CIRCOM_BIN'].replace(/[\\/][^\\/]*$/, '')
    : resolve('circuits/bin');
  process.env['PATH'] = circomDir + delimiter + (process.env['PATH'] ?? '');
  compiled = await wasmTester(CIRCUIT, { ...compileOptions, O: 2 });
});

/** Line ranges of the five P-12 fences in the circuit source. */
function fenceRanges(): Map<number, [number, number]> {
  const ranges = new Map<number, [number, number]>();
  readFileSync(SOURCE, 'utf8')
    .split('\n')
    .forEach((text, i) => {
      const open = /\/\/ >>> PROTECTED P-12 group (\d):/.exec(text);
      if (open) ranges.set(Number(open[1]), [i + 1, -1]);
      const close = /\/\/ <<< PROTECTED P-12 group (\d)\s*$/.exec(text);
      const range = close && ranges.get(Number(close[1]));
      if (range) range[1] = i + 1;
    });
  return ranges;
}

/** Returns the lines of schedule_bound.circom that the failed assertion reports, or null if the witness was accepted. */
async function failedLines(input: ScheduleInput): Promise<number[] | null> {
  const tester = await fresh();
  try {
    await tester.calculateWitness(input, true);
    return null;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    expect(message).toContain('Assert Failed');
    return [...message.matchAll(/template ScheduleBound_\d+ line: (\d+)/g)].map((m) => Number(m[1]));
  }
}

async function expectRejectedInGroup(input: ScheduleInput, group: number) {
  const range = fenceRanges().get(group);
  expect(range, `group ${group} fence`).toBeDefined();
  const lines = await failedLines(input);
  expect(lines, 'witness was accepted').not.toBeNull();
  expect(lines?.length, 'no source line reported').toBeGreaterThan(0);
  for (const line of lines ?? []) {
    expect(line).toBeGreaterThanOrEqual(range?.[0] ?? 0);
    expect(line).toBeLessThanOrEqual(range?.[1] ?? 0);
  }
}

const valid = validInput();
const ms = valid.milestoneIdx;

describe('fences', () => {
  it('has all five constraint groups fenced, in order', () => {
    const ranges = fenceRanges();
    expect([...ranges.keys()]).toEqual([1, 2, 3, 4, 5]);
    let previousEnd = 0;
    for (const [start, end] of ranges.values()) {
      expect(start).toBeGreaterThan(previousEnd);
      expect(end).toBeGreaterThan(start);
      previousEnd = end;
    }
  });
});

describe('valid witnesses', () => {
  it('accepts the valid input (witness generation and R1CS)', async () => {
    const witness = await compiled.calculateWitness(valid, true);
    await compiled.checkConstraints(witness);
  });

  it('accepts slack: bound and finish above the longest path', async () => {
    const x = { ...structuredClone(valid), boundDays: valid.boundDays + 7 };
    await (await fresh()).calculateWitness(x, true);
    const y = { ...structuredClone(valid), finish: valid.finish.map((f, i) => (i === ms ? f + 2 : f)) };
    y.boundDays = valid.boundDays + 2;
    await (await fresh()).calculateWitness(y, true);
  });

  it('ignores the precedence of an inactive edge', async () => {
    const x = structuredClone(valid);
    x.edgeFrom[N_EDGES - 1] = 3;
    x.edgeTo[N_EDGES - 1] = 1; // would need finish[1] >= finish[3] + duration[1]
    expect(valid.finish[1]).toBeLessThan((valid.finish[3] ?? 0) + (valid.duration[1] ?? 0));
    await (await fresh()).calculateWitness(recommitted(x, {}), true);
  });
});

describe('group 1: commitment preimage', () => {
  const cases: [string, ScheduleInput][] = [
    ['commitment off by one', { ...valid, commitment: (BigInt(valid.commitment) + 1n).toString() }],
    ['milestoneRef is not the committed one (D-31)', { ...valid, milestoneRef: (BigInt(valid.milestoneRef) + 1n).toString() }],
    // A cheaper active task passes groups 2 to 5 with the same bound, so only the commitment can stop it (D-31).
    ['milestoneIdx is not the committed one (cheaper task)', { ...valid, milestoneIdx: 1 }],
    ['a task duration changed after committing', { ...valid, duration: valid.duration.map((d, i) => (i === 2 ? 1 : d)) }],
    ['an edge endpoint changed after committing', { ...valid, edgeTo: valid.edgeTo.map((t, e) => (e === 0 ? 2 : t)) }],
    ['salt changed', { ...valid, salt: (BigInt(valid.salt) + 1n).toString() }],
  ];
  for (const [name, input] of cases) {
    it(`rejects: ${name}`, () => expectRejectedInGroup(input, 1));
  }
});

describe('group 2: task ranges', () => {
  const cases: [string, ScheduleInput][] = [
    ['task active is not boolean', recommitted(valid, { active: valid.active.map((a, i) => (i === N_TASKS - 1 ? 2 : a)) })],
    ['task duration >= 2^16', recommitted(valid, { duration: valid.duration.map((d, i) => (i === N_TASKS - 1 ? 65536 : d)) })],
    ['task finish >= 2^16', { ...valid, finish: valid.finish.map((f, i) => (i === N_TASKS - 1 ? 65536 : f)) }],
    ['finish below duration * active', { ...valid, finish: valid.finish.map((f, i) => (i === 0 ? (valid.duration[0] ?? 0) - 1 : f)) }],
  ];
  for (const [name, input] of cases) {
    it(`rejects: ${name}`, () => expectRejectedInGroup(input, 2));
  }
});

describe('group 3: edge precedence', () => {
  const e = 2; // edge 1 -> 3
  const from = valid.edgeFrom[e] ?? 0;
  const to = valid.edgeTo[e] ?? 0;
  const cases: [string, ScheduleInput][] = [
    [
      'finish[to] one day short of finish[from] + duration[to]',
      { ...valid, finish: valid.finish.map((f, i) => (i === to ? (valid.finish[from] ?? 0) + (valid.duration[to] ?? 0) - 1 : f)) },
    ],
    ['finish[to] equal to finish[from]', { ...valid, finish: valid.finish.map((f, i) => (i === to ? (valid.finish[from] ?? 0) : f)) }],
    ['edge active is not boolean', recommitted(valid, { edgeActive: valid.edgeActive.map((a, k) => (k === N_EDGES - 1 ? 2 : a)) })],
    ['edge endpoint >= MAX_TASKS', recommitted(valid, { edgeTo: valid.edgeTo.map((t, k) => (k === N_EDGES - 1 ? N_TASKS : t)) })],
    ['edge source >= MAX_TASKS', recommitted(valid, { edgeFrom: valid.edgeFrom.map((t, k) => (k === N_EDGES - 1 ? N_TASKS : t)) })],
  ];
  for (const [name, input] of cases) {
    it(`rejects: ${name}`, () => expectRejectedInGroup(input, 3));
  }
});

describe('group 4: milestone within bound', () => {
  const cases: [string, ScheduleInput][] = [
    ['bound one day below finish[milestone]', { ...valid, boundDays: valid.boundDays - 1 }],
    ['boundDays >= 2^16', { ...valid, boundDays: 70000 }],
    ['milestoneIdx >= MAX_TASKS', recommitted(valid, { milestoneIdx: N_TASKS })],
  ];
  for (const [name, input] of cases) {
    it(`rejects: ${name}`, () => expectRejectedInGroup(input, 4));
  }
});

describe('group 5: milestone active', () => {
  const cases: [string, ScheduleInput][] = [
    ['milestone task inactive', recommitted(valid, { active: valid.active.map((a, i) => (i === ms ? 0 : a)) })],
    // Padding slot: finish 0 <= bound, so only "active" can stop a proof about a task that does not exist.
    ['milestoneIdx points at a padding task', recommitted(valid, { milestoneIdx: N_TASKS - 1 })],
  ];
  for (const [name, input] of cases) {
    it(`rejects: ${name}`, () => expectRejectedInGroup(input, 5));
  }
});

describe('R1CS, independent of the witness generator', () => {
  it('rejects the flip of any single input signal in a valid witness', async () => {
    const witness = await compiled.calculateWitness(valid, true);
    await compiled.loadSymbols();
    const names = [
      'commitment', 'milestoneRef', 'milestoneIdx', 'boundDays', 'salt',
      ...Array.from({ length: N_TASKS }, (_, i) => [`duration[${i}]`, `active[${i}]`, `finish[${i}]`]).flat(),
      ...Array.from({ length: N_EDGES }, (_, e) => [`edgeFrom[${e}]`, `edgeTo[${e}]`, `edgeActive[${e}]`]).flat(),
    ];
    expect(names).toHaveLength(5 + 3 * N_TASKS + 3 * N_EDGES);
    for (const name of names) {
      const idx = compiled.symbols?.[`main.${name}`]?.varIdx;
      expect(idx, `symbol main.${name}`).toBeGreaterThan(0);
      const tampered = [...witness];
      tampered[idx ?? 0] = (tampered[idx ?? 0] ?? 0n) + 1n;
      await expect(compiled.checkConstraints(tampered), `flip of ${name}`).rejects.toThrow("Constraint doesn't match");
    }
  });

  it('puts the public inputs first, in the order commitment, milestoneRef, milestoneIdx, boundDays', async () => {
    const witness = await compiled.calculateWitness(valid, true);
    expect(witness.slice(0, 5).map(String)).toEqual(
      ['1', valid.commitment, valid.milestoneRef, String(valid.milestoneIdx), String(valid.boundDays)],
    );
  });
});

describe('Groth16 (development setup, small instance)', () => {
  it('proves and verifies, and rejects tampered public signals', async () => {
    const r1cs = `${OUT}/schedule_8_16.r1cs`;
    const wasm = `${OUT}/schedule_8_16_js/schedule_8_16.wasm`;
    const zkey0 = `${OUT}/schedule_8_16_0.zkey`;
    const zkey = `${OUT}/schedule_8_16.zkey`;
    await snarkjs.zKey.newZKey(r1cs, PTAU, zkey0);
    await snarkjs.zKey.contribute(zkey0, zkey, 'veil test setup', 'test entropy, not secret');
    const vkey = await snarkjs.zKey.exportVerificationKey(zkey);

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(valid, wasm, zkey);
    expect(publicSignals).toEqual([valid.commitment, valid.milestoneRef, String(valid.milestoneIdx), String(valid.boundDays)]);
    expect(await snarkjs.groth16.verify(vkey, publicSignals, proof)).toBe(true);

    for (let k = 0; k < publicSignals.length; k++) {
      const tampered = publicSignals.map((s, i) => (i === k ? (BigInt(s) + 1n).toString() : s));
      expect(await snarkjs.groth16.verify(vkey, tampered, proof), `public signal ${k}`).toBe(false);
    }

    // No proof exists for a false statement: the prover cannot even build a witness.
    await expect(snarkjs.groth16.fullProve({ ...valid, boundDays: valid.boundDays - 1 }, wasm, zkey)).rejects.toThrow();
  });
});
