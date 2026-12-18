// Rehearsal of the whole phase-2 ceremony on this machine, into a scratch folder under circuits/build/ (git-ignored):
// compile, init, three contributors who each work in a folder of their own (handoff, contribute, accept: what an
// independent contributor on another machine does), a beacon, finalize, an independent from-scratch verification, and
// the switch (`install`) into a scratch copy of the app's pinned files (<out>/app), never into this repository's own.
//
// Usage: npm run ceremony:dry-run [-- --out circuits/build/<folder>] [-- --production] [-- --circuit parallel|staffed]
//   --circuit    which circuit (scripts/circuits.mjs); default the one the app ships (BOUND_CIRCUIT). The switch is
//                rehearsed for it, so it must be the circuit the app stages.
//   default      its 8-task / 16-edge test instance (test/circuits/schedule_8_16.circom, schedule_staffed_8_16.circom):
//                minutes, not hours.
//   --production its real 64 / 128 main (circuits/schedule_bound_main.circom, schedule_bound_staffed_main.circom): the
//                full-size rehearsal.
// Needs what `npm run build:circuits` needs: circom 2.2.3 (circuits/bin or CIRCOM_BIN) and
// circuits/ptau/powersOfTau28_hez_final_17.ptau. Downloads nothing.
//
// This is a REHEARSAL. The beacon is a fixed example value, so the result is rejected by `ceremony verify` under the
// default (production) policy on purpose, and nothing it writes is ever a key to ship. It does not touch circuits/build/
// vkey*.json, circuitId*.txt or any pin.
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { circuitFiles, shippedCircuit } from '../circuits.mjs';
import { installCeremonyKey } from './install.mjs';
import { PTAU, acceptContribution, applyBeacon, compileCircuit, contribute, finalizeCeremony, handoff, initCeremony, sha256File, verifyCeremony } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** What the rehearsal declares and checks against: the production floors would reject its beacon exponent. */
export const REHEARSAL_POLICY = Object.freeze({ minContributors: 3, minBeaconIterationsExp: 10 });
const REHEARSAL_BEACON = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'; // the snarkjs README's example
export const REHEARSAL_NAMES = ['Rehearsal contributor 1', 'Rehearsal contributor 2', 'Rehearsal contributor 3'];

export async function runDryRun({ root = ROOT, outDir = 'circuits/build/ceremony-dry-run', production = false, circuit = shippedCircuit(root), log = () => {} } = {}) {
  const c = circuitFiles(circuit);
  const buildDir = path.resolve(root, 'circuits', 'build');
  const out = path.resolve(root, outDir);
  // The folder is wiped first, so it must be a folder of its own inside circuits/build/.
  if (!out.startsWith(buildDir + path.sep) || out === buildDir) throw new Error(`--out must be a folder inside circuits/build/, got ${outDir}`);
  const ptau = path.join(root, 'circuits', 'ptau', PTAU.file);
  if (!fs.existsSync(ptau)) throw new Error(`missing circuits/ptau/${PTAU.file} (see the header of scripts/build-circuits.mjs)`);
  if (sha256File(ptau) !== PTAU.sha256) throw new Error(`circuits/ptau/${PTAU.file} does not match its pinned SHA-256 ${PTAU.sha256}`);

  const timings = {};
  const step = async (label, fn) => {
    const t = performance.now();
    const value = await fn();
    timings[label] = Number(((performance.now() - t) / 1000).toFixed(1));
    log(`  ${label}: ${timings[label]} s`);
    return value;
  };

  fs.rmSync(out, { recursive: true, force: true });
  const rel = (...p) => path.relative(root, path.join(out, ...p)).split(path.sep).join('/');
  const main = production ? `circuits/${c.main}.circom` : c.rehearsalMain;
  log(`Rehearsal of the phase-2 ceremony on ${main} (${circuit}). NOT a real ceremony: never use its keys.`);

  const compiled = await step('compile (--O2)', () => compileCircuit({ root, main, outDir: rel('compile'), log }));
  const compiledDir = path.join(out, 'compile');
  const dir = path.join(out, 'ceremony');
  await step('init (zkey new)', () =>
    initCeremony({ dir, r1cs: compiled.r1cs, ptau, circuitName: production ? c.out : path.basename(c.rehearsalMain, '.circom'), policy: { ...REHEARSAL_POLICY, beaconRule: 'REHEARSAL: a fixed example value, not public randomness' } }),
  );
  // Each contributor gets only the public files in a folder of their own, contributes there, and the coordinator takes the
  // step back only after checking it. 'init': the contributors here trust the init key this script made, so they verify
  // from it (cheap); a real contributor verifies from scratch, the default of `ceremony contribute`.
  const outboxes = [];
  for (const [i, name] of REHEARSAL_NAMES.entries()) {
    const outbox = path.join(out, `contributor-${i + 1}`);
    outboxes.push(outbox);
    await step(`contribution ${i + 1} (handoff, contribute, accept)`, async () => {
      handoff({ dir, out: outbox, withInit: true });
      await contribute({ dir: outbox, ptau, name, verifyInput: 'init' });
      await acceptContribution({ dir, from: outbox, ptau, verifyMode: 'init' });
    });
  }
  await step('beacon (2^10)', () =>
    applyBeacon({ dir, ptau, beaconHex: REHEARSAL_BEACON, beaconSource: 'REHEARSAL: the snarkjs README example value, not public randomness', iterationsExp: 10, verifyInput: 'init' }),
  );
  await step('finalize', () => finalizeCeremony({ dir, ptau, policy: REHEARSAL_POLICY, verifyMode: 'init' }));
  // The auditor's view: nothing trusted but r1cs + ptau + final key + transcript. Rebuilds the init key from scratch.
  const verified = await step('independent verify (from scratch)', () => verifyCeremony({ dir, ptau, policy: REHEARSAL_POLICY, verifyMode: 'scratch', log }));
  if (!verified.ok) throw new Error('the rehearsal did not pass its own verification');

  // The switch, rehearsed on a scratch copy of the files it changes. The 8/16 test circuit is another circuit than the
  // pinned one, so its wasm differs on purpose there; at --production it must be the pinned wasm (gate G6).
  const app = path.join(out, 'app');
  for (const f of ['src/store/vkey.ts', 'static/shared/prover-assets.ts', `circuits/build/${c.vkey}`, `circuits/build/${c.id}`]) {
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(app, f));
  }
  const installed = await step('install into a scratch copy of the app', () =>
    installCeremonyKey({ root: app, dir, compiled: compiledDir, ptau, policy: REHEARSAL_POLICY, verifyMode: 'init', allowCircuitChange: !production, circuit, log }),
  );

  const last = verified.transcript.steps[verified.transcript.steps.length - 1];
  return {
    circuit,
    dir,
    outboxes,
    compiled: compiledDir,
    app,
    installed,
    wasm: compiled.wasm,
    r1cs: compiled.r1cs,
    zkey: path.join(dir, last.file),
    vkey: path.join(dir, 'vkey.json'),
    ptau,
    circuitId: verified.circuitId,
    transcript: verified.transcript,
    timings,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, production: { type: 'boolean' }, circuit: { type: 'string' } }, strict: true });
  try {
    const r = await runDryRun({ outDir: values.out, production: values.production === true, ...(values.circuit ? { circuit: values.circuit } : {}), log: (l) => console.log(l) });
    console.log(`\nRehearsal passed: ${r.transcript.steps.length - 2} contributors, a rehearsal beacon, circuitId ${r.circuitId}.`);
    console.log(`Files: ${path.relative(ROOT, r.dir)} (git-ignored). These are rehearsal keys: never ship them.`);
    console.log(`Switch rehearsed into ${path.relative(ROOT, r.app)}: circuit id ${r.installed.previousCircuitId} -> ${r.installed.circuitId}. This repository's own pins are unchanged.`);
    process.exit(0);
  } catch (e) {
    console.error(`ceremony:dry-run FAILED: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
