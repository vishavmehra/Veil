// docs/plans/p2-production-proof.md §5. A full rehearsal of the phase-2 ceremony on the 8-task / 16-edge test instance of
// the circuit the app ships (BOUND_CIRCUIT; files per circuit from scripts/circuits.mjs) with the real snarkjs: compile, init, three contributors who each work in a folder of their own (handoff, contribute, accept),
// a beacon, finalize, an independent from-scratch verification, and the switch (install) into a scratch copy of the app.
// Run with `npm run test:circuits`; needs circom 2.2.3 (circuits/bin or CIRCOM_BIN) and the pinned powers-of-tau file
// (see scripts/build-circuits.mjs). Downloads nothing, and touches neither circuits/build/vkey*.json nor any pin.
//
// What is tested:
//  1. The rehearsal finishes: three contributions and a beacon, in order, every hash chained, the transcript final.
//  2. The final key is a working key: a real proof of a valid witness verifies under the exported vkey, a changed public
//     signal does not, and the live (64/128) vkey does not accept it.
//  3. A rehearsal can never pass as production: the default `ceremony verify` policy rejects its beacon exponent.
//  4. A changed key is rejected by the cryptographic check alone (the transcript is made to agree with the changed file).
//  5. The commands refuse what they must: a closed ceremony, a repeated name, a beacon before enough contributions,
//     an input key that is not the one the transcript ends with.
//  6. The coordinator takes back a contributor's step only if it extends the record by exactly that step: a rewritten
//     history and a contribution built on an older key are refused.
//  7. The switch puts the ceremony key everywhere the app pins one (build files, backend pin, browser pins, transcript),
//     a proof made from the staged files verifies on the backend's path and the verifier page's path, the old key refuses
//     it, a rehearsal, a changed circuit or a circuit the app does not stage is refused with nothing written, and this
//     repository's own pins never move.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as snarkjs from 'snarkjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT, commit, planStaffed, staffingWitness, type Edge, type Task } from '../../packages/core/src/index';
import { poseidonChain } from '../../packages/crypto/src/poseidon';
import { circuitFiles } from '../../scripts/circuits.mjs';
import { REHEARSAL_NAMES, REHEARSAL_POLICY, runDryRun, type DryRunResult } from '../../scripts/ceremony/dry-run.mjs';
import { installCeremonyKey } from '../../scripts/ceremony/install.mjs';
import { acceptContribution, applyBeacon, contribute, readTranscript, sha256File, verifyCeremony } from '../../scripts/ceremony/lib.mjs';
import type { Transcript } from '../../scripts/ceremony/transcript.mjs';
import { verifyGroth16Snarkjs } from '../../src/store/groth16';
import { circuitIdOf, PINNED_CIRCUIT_ID, PINNED_STAFFED_CIRCUIT_ID } from '../../src/store/vkey';
import { PROVER_FILES } from '../../static/shared/prover-assets';
import { groth16Verifier } from '../../verifier/snark';
import { validInput } from './schedule.fixture';

const OUT = 'circuits/build/ceremony-test';
const CIRCUIT = BOUND_CIRCUIT;
const C = circuitFiles(CIRCUIT);
const OTHER = CIRCUIT === 'staffed' ? 'parallel' : 'staffed';
/** The id this repository pins for the circuit, which the switch replaces. */
const PINNED_ID = CIRCUIT === 'staffed' ? PINNED_STAFFED_CIRCUIT_ID : PINNED_CIRCUIT_ID;
/** The live (64/128) key of the circuit. */
const liveVkey: unknown = JSON.parse(readFileSync(`circuits/build/${C.vkey}`, 'utf8'));
/** The files the switch changes in the app's source tree (the proving files under static/veil/public/ are git-ignored). */
const PINNED_FILES = ['src/store/vkey.ts', 'static/shared/prover-assets.ts', `circuits/build/${C.vkey}`, `circuits/build/${C.id}`];
let run: DryRunResult;

/** This repository's own pinned files before the rehearsal, to show it never touches them (before or after a real switch). */
const OWN_PINS = [...PINNED_FILES, `circuits/build/${C.marker}`];
let ownPinsBefore: (string | undefined)[];
const readOwnPins = () => OWN_PINS.map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : undefined));

beforeAll(async () => {
  ownPinsBefore = readOwnPins();
  run = await runDryRun({ outDir: OUT, circuit: CIRCUIT });
});

/** A valid 8/16 witness for the rehearsed circuit: the fixture's plan, and for the staffed circuit two people on it. */
function rehearsalInput(): Record<string, unknown> {
  const x = validInput();
  if (CIRCUIT === 'parallel') return { ...x };
  const who = [1, 2, 1, 2, 1, 2, 0, 0];
  const tasks: Task[] = x.duration.map((d, i) => ({ idx: i, durationDays: d, assignee: who[i] ?? 0, active: x.active[i] === 1 ? 1 : 0 }));
  const edges: Edge[] = x.edgeFrom.map((f, e) => ({ from: f, to: x.edgeTo[e] ?? 0, active: x.edgeActive[e] === 1 ? 1 : 0 }));
  const plan = planStaffed(tasks, edges, x.milestoneIdx);
  if ('error' in plan) throw new Error(plan.error);
  const commitment = commit(poseidonChain, BigInt(x.salt), BigInt(x.milestoneRef), x.milestoneIdx, tasks, edges, 'staffed').toString();
  return { ...x, commitment, boundDays: plan.milestoneFinish, assignee: who, finish: [...plan.finish], perm: [...staffingWitness(tasks, plan).perm] };
}

/** An empty path for a test's own folder: whatever an earlier run left there is removed first. */
function fresh(label: string): string {
  const to = `${OUT}-${label}`;
  rmSync(to, { recursive: true, force: true });
  return to;
}
/** A private copy of the finished ceremony folder, for tests that change it. */
function copyOf(label: string): string {
  const to = fresh(label);
  cpSync(run.dir, to, { recursive: true });
  return to;
}
/** The coordinator's folder as it stood after its first `keep` steps: later keys, the vkey and the final section gone. */
function rewound(label: string, keep: number): string {
  const dir = copyOf(label);
  const t = readTranscript(dir);
  for (const s of t.steps.slice(keep)) rmSync(join(dir, s.file), { force: true });
  rmSync(join(dir, 'vkey.json'), { force: true });
  writeTranscript(dir, { ...t, steps: t.steps.slice(0, keep), final: undefined });
  return dir;
}
const outbox = (i: number): string => {
  const o = run.outboxes[i - 1];
  if (o === undefined) throw new Error(`no contributor ${i}`);
  return o;
};
const zkeyFile = (n: number) => `circuit_${String(n).padStart(4, '0')}.zkey`;
/** A scratch app holding this repository's pinned files as they are now: what the switch starts from. */
function appCopy(label: string): string {
  const to = fresh(label);
  for (const f of PINNED_FILES) {
    mkdirSync(join(to, dirname(f)), { recursive: true });
    copyFileSync(f, join(to, f));
  }
  return to;
}
const writeTranscript = (dir: string, t: unknown) => writeFileSync(join(dir, 'ceremony.json'), new TextEncoder().encode(JSON.stringify(t, null, 2) + '\n'));
/** Reopen the ceremony after its second contribution: the later steps and the final section are cut from the transcript. */
function reopened(label: string): string {
  const dir = copyOf(label);
  const t = readTranscript(dir) as Partial<Transcript> & { steps: Transcript['steps'] };
  writeTranscript(dir, { ...t, steps: t.steps.slice(0, 3), final: undefined });
  return dir;
}
/** True if the check refuses: either it says not ok, or snarkjs throws on the damaged key. */
async function refuses(promise: Promise<{ ok: boolean }>): Promise<boolean> {
  try {
    return !(await promise).ok;
  } catch {
    return true;
  }
}

describe(`ceremony rehearsal on the 8/16 ${CIRCUIT} circuit`, () => {
  it('rehearses the circuit the app ships', () => {
    expect(run.circuit).toBe(CIRCUIT);
    expect(run.transcript.circuit.name).toBe(C.rehearsalMain.replace(/^.*\//, '').replace(/\.circom$/, ''));
  });

  it('finishes: three contributions then a beacon, chained, and the transcript is final', () => {
    const t = run.transcript;
    expect(t.steps.map((s) => s.type)).toEqual(['init', 'contribution', 'contribution', 'contribution', 'beacon']);
    expect(t.steps.slice(1, 4).map((s) => (s.type === 'contribution' ? s.name : ''))).toEqual([...REHEARSAL_NAMES]);
    t.steps.slice(1).forEach((s, i) => expect(s.type !== 'init' && s.inputSha256).toBe(t.steps[i]?.sha256));
    expect(new Set(t.steps.map((s) => s.sha256)).size).toBe(5);
    expect(t.final?.circuitId).toBe(run.circuitId);
    expect(t.final?.zkeySha256).toBe(sha256File(run.zkey));
    expect(t.circuit.r1cs.sha256).toBe(sha256File(run.r1cs));
  });

  it('makes a final key that proves: the proof verifies under the exported vkey and nowhere else', async () => {
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(rehearsalInput(), run.wasm, run.zkey);
    const vkey: unknown = JSON.parse(readFileSync(run.vkey, 'utf8'));
    expect(await snarkjs.groth16.verify(vkey, publicSignals, proof)).toBe(true);
    const wrongSignal = [...publicSignals.slice(0, 3), String(Number(publicSignals[3]) + 1)];
    expect(await snarkjs.groth16.verify(vkey, wrongSignal, proof)).toBe(false);
    expect(await snarkjs.groth16.verify(liveVkey, publicSignals, proof)).toBe(false); // the live circuit's key is another key
  });

  it('is rejected under the production policy, so a rehearsal can never pass as production', async () => {
    const r = await verifyCeremony({ dir: run.dir, ptau: run.ptau, verifyMode: 'init' });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.rule)).toEqual(['beacon']);
    expect(r.errors[0]?.message).toMatch(/numIterationsExp 10 is below the required 20/);
  });

  it('passes the rehearsal policy, naming the same circuit id', async () => {
    const r = await verifyCeremony({ dir: run.dir, ptau: run.ptau, policy: REHEARSAL_POLICY, verifyMode: 'init' });
    expect(r).toMatchObject({ ok: true, circuitId: run.circuitId });
  });

  it('rejects a changed key even when the transcript is made to agree with it', async () => {
    const dir = copyOf('tampered');
    const t = readTranscript(dir);
    const last = t.steps[t.steps.length - 1];
    if (!last || last.type !== 'beacon' || !t.final) throw new Error('unexpected transcript shape');
    const file = join(dir, last.file);
    const bytes = readFileSync(file);
    const at = Math.floor(bytes.length / 2);
    bytes[at] = (bytes[at] ?? 0) ^ 0x01;
    writeFileSync(file, bytes);
    const sha = sha256File(file);
    writeTranscript(dir, { ...t, steps: [...t.steps.slice(0, -1), { ...last, sha256: sha }], final: { ...t.final, zkeySha256: sha } });
    expect(await refuses(verifyCeremony({ dir, ptau: run.ptau, policy: REHEARSAL_POLICY, verifyMode: 'init' }))).toBe(true);
  });

  it('rejects a transcript whose file hash is not the file (a swapped key)', async () => {
    const dir = copyOf('swapped');
    const t = readTranscript(dir);
    const first = t.steps[1];
    if (!first || first.type !== 'contribution') throw new Error('unexpected transcript shape');
    const other = { ...first, sha256: '0'.repeat(63) + '1' };
    writeTranscript(dir, { ...t, steps: [t.steps[0], other, ...t.steps.slice(2)] });
    const r = await verifyCeremony({ dir, ptau: run.ptau, policy: REHEARSAL_POLICY, verifyMode: 'init' });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.rule)).toContain('observed');
  });

  it('refuses to add to a closed ceremony', async () => {
    await expect(contribute({ dir: run.dir, ptau: run.ptau, name: 'Latecomer', verifyInput: 'none' })).rejects.toThrow(/closed/);
  });

  it('refuses a repeated name, a beacon before enough contributions, and an input key that is not the last', async () => {
    const dir = reopened('open');
    await expect(contribute({ dir, ptau: run.ptau, name: 'REHEARSAL CONTRIBUTOR 1', verifyInput: 'none' })).rejects.toThrow(/already in the ceremony/);
    await expect(
      applyBeacon({ dir, ptau: run.ptau, beaconHex: 'ab'.repeat(16), beaconSource: 'test', iterationsExp: 10, verifyInput: 'none' }),
    ).rejects.toThrow(/2 contributions so far, the policy requires 3/);
    const damaged = join(dir, 'circuit_0002.zkey');
    const bytes = readFileSync(damaged);
    bytes[bytes.length - 100] = (bytes[bytes.length - 100] ?? 0) ^ 0x01;
    writeFileSync(damaged, bytes);
    await expect(contribute({ dir, ptau: run.ptau, name: 'Honest newcomer', verifyInput: 'none' })).rejects.toThrow(/not the key the transcript ends with/);
  });

  it('refuses a bad name and a bad beacon before doing any work', async () => {
    const dir = run.dir; // the arguments are checked before the folder is read, so nothing here can change it
    await expect(contribute({ dir, ptau: run.ptau, name: 'bad\nname', verifyInput: 'none' })).rejects.toThrow(/name:/);
    for (const beaconHex of ['', 'abc', 'zz']) {
      await expect(applyBeacon({ dir, ptau: run.ptau, beaconHex, beaconSource: 's', iterationsExp: 20, verifyInput: 'none' })).rejects.toThrow(/beacon value/);
    }
    await expect(applyBeacon({ dir, ptau: run.ptau, beaconHex: 'ab', beaconSource: 's', iterationsExp: 9, verifyInput: 'none' })).rejects.toThrow(/exponent/);
    await expect(applyBeacon({ dir, ptau: run.ptau, beaconHex: 'ab', beaconSource: ' ', iterationsExp: 20, verifyInput: 'none' })).rejects.toThrow(/beacon source/);
  });
});

describe('independent contributors', () => {
  it('each worked in a folder of their own holding only the public files, and the coordinator took back exactly their step', () => {
    for (let i = 1; i <= REHEARSAL_NAMES.length; i++) {
      const sent = new Set(['ceremony.json', 'circuit.r1cs', zkeyFile(0), zkeyFile(i - 1)]);
      const returned = [...sent, zkeyFile(i), `attestation-${String(i).padStart(4, '0')}.txt`];
      expect(readdirSync(outbox(i)).sort()).toEqual(returned.sort());
      expect(run.transcript.steps[i]).toEqual(readTranscript(outbox(i)).steps[i]);
      expect(sha256File(join(run.dir, zkeyFile(i)))).toBe(sha256File(join(outbox(i), zkeyFile(i))));
    }
  });

  it('refuses a returned folder that rewrites an earlier step or adds more than one, and changes nothing', async () => {
    const dir = rewound('accept-history', 2); // init and contributor 1: contributor 2 is due
    const back = fresh('accept-history-back');
    cpSync(outbox(2), back, { recursive: true });
    const t = readTranscript(back);
    const renamed = t.steps.map((s, i) => (i === 1 && s.type === 'contribution' ? { ...s, name: 'Someone else' } : s));
    writeTranscript(back, { ...t, steps: renamed });
    await expect(acceptContribution({ dir, from: back, ptau: run.ptau, verifyMode: 'init' })).rejects.toThrow(/rewrites an earlier step/);
    writeTranscript(back, { ...t, steps: [...t.steps, t.steps[2]] });
    await expect(acceptContribution({ dir, from: back, ptau: run.ptau, verifyMode: 'init' })).rejects.toThrow(/should hold 3 steps, it holds 4/);
    expect(readTranscript(dir).steps).toHaveLength(2);
    expect(existsSync(join(dir, zkeyFile(2)))).toBe(false);
  });

  it('refuses a contribution built on an older key, even when its transcript claims the right input', async () => {
    const dir = rewound('accept-fork', 3); // init and two contributions: the third is due
    const older = rewound('accept-fork-older', 2); // a dishonest third contributor starts from contributor 1's key instead
    await contribute({ dir: older, ptau: run.ptau, name: 'Forker', verifyInput: 'none' });
    const forked = readTranscript(older).steps[2];
    const mine = readTranscript(dir);
    const input = mine.steps[2];
    if (forked?.type !== 'contribution' || input === undefined) throw new Error('unexpected transcript shape');
    const back = fresh('accept-fork-back');
    mkdirSync(back, { recursive: true });
    copyFileSync(join(older, forked.file), join(back, zkeyFile(3)));
    writeTranscript(back, { ...mine, steps: [...mine.steps, { ...forked, file: zkeyFile(3), inputSha256: input.sha256 }] });
    await expect(acceptContribution({ dir, from: back, ptau: run.ptau, verifyMode: 'init' })).rejects.toThrow(
      /refused[\s\S]*the key holds 2 contributions, the transcript lists 3/,
    );
    expect(readTranscript(dir).steps).toHaveLength(3);
    expect(existsSync(join(dir, zkeyFile(3)))).toBe(false);
  });
});

describe('the switch, rehearsed on a scratch copy of the app', () => {
  const app = (...p: string[]) => join(run.app, ...p);
  const prover = (f: string) => app('static', 'veil', 'public', 'prover', f);

  it('puts the ceremony key everywhere the app pins one, changing one line of the backend pin', () => {
    const id = run.circuitId;
    expect(run.installed).toMatchObject({ circuit: CIRCUIT, circuitId: id, previousCircuitId: PINNED_ID, wasmChanged: true });
    expect(readFileSync(app(`circuits/build/${C.vkey}`), 'utf8')).toBe(readFileSync(run.vkey, 'utf8'));
    expect(sha256File(app(`circuits/build/${C.vkey}`))).toBe(id);
    expect(readFileSync(app(`circuits/build/${C.id}`), 'utf8')).toBe(id);
    expect(readFileSync(app('src/store/vkey.ts'), 'utf8')).toBe(readFileSync('src/store/vkey.ts', 'utf8').replace(PINNED_ID, id ?? ''));
    const assets = readFileSync(app('static/shared/prover-assets.ts'), 'utf8');
    expect(assets).toContain(`vkeySha256: '${id}'`);
    expect(assets).toContain(`zkeySha256: '${sha256File(run.zkey)}'`);
    expect(assets).toContain(`wasmSha256: '${sha256File(run.wasm)}'`);
    expect(assets).toContain(`circuit: '${CIRCUIT}'`);
    expect(sha256File(app(`circuits/build/${C.out}_final.zkey`))).toBe(sha256File(run.zkey));
    // the record, and the build:circuits guard's marker for this circuit
    expect((JSON.parse(readFileSync(app(`circuits/build/${C.marker}`), 'utf8')) as Transcript).final?.circuitId).toBe(id);
    expect(sha256File(prover('schedule.vkey.json'))).toBe(id);
  });

  it("leaves this repository's own pins where they were", () => {
    expect(run.circuitId).not.toBe(PINNED_ID);
    expect(readOwnPins()).toEqual(ownPinsBefore);
    expect(sha256File(`circuits/build/${C.vkey}`)).toBe(PINNED_ID);
    expect(PROVER_FILES.vkeySha256).toBe(PINNED_ID);
  });

  it("makes staged files that prove: the backend's check and the verifier page's check accept it, the old key does not", async () => {
    const parts = Array.from({ length: run.installed.zkeyParts }, (_, i) => readFileSync(prover(`schedule.zkey.${i}`)));
    const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      joined.set(p, at);
      at += p.length;
    }
    const zkey = app('reassembled.zkey');
    writeFileSync(zkey, joined);
    expect(sha256File(zkey)).toBe(sha256File(run.zkey));
    const vkey: unknown = JSON.parse(readFileSync(prover('schedule.vkey.json'), 'utf8'));
    expect(circuitIdOf(vkey)).toBe(run.circuitId); // the id the backend computes for the key it bundles
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(rehearsalInput(), prover('schedule.wasm'), zkey);
    expect(await verifyGroth16Snarkjs(vkey, publicSignals, proof)).toBe(true);
    expect(await groth16Verifier(snarkjs, vkey)(publicSignals, proof)).toBe(true);
    expect(await verifyGroth16Snarkjs(liveVkey, publicSignals, proof)).toBe(false);
  });

  it('refuses, writing nothing, a ceremony below the production floors, a circuit that changed, and a circuit not staged', async () => {
    const root = appCopy('app-refused');
    const input = { root, dir: run.dir, compiled: run.compiled, ptau: run.ptau, verifyMode: 'init' as const, circuit: CIRCUIT };
    await expect(installCeremonyKey(input)).rejects.toThrow(/does not pass verify/); // the rehearsal beacon is 2^10
    await expect(installCeremonyKey({ ...input, policy: REHEARSAL_POLICY })).rejects.toThrow(/the circuit or the compiler changed/);
    await expect(installCeremonyKey({ ...input, policy: REHEARSAL_POLICY, allowCircuitChange: true, circuit: OTHER })).rejects.toThrow(
      new RegExp(`stages the ${CIRCUIT} circuit, not ${OTHER}`),
    );
    for (const f of PINNED_FILES) expect(readFileSync(join(root, f), 'utf8')).toBe(readFileSync(f, 'utf8'));
    for (const other of [C.marker, circuitFiles(OTHER).marker]) expect(existsSync(join(root, 'circuits/build', other))).toBe(false);
    expect(existsSync(join(root, 'static/veil'))).toBe(false);
  });
});
