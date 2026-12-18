// Build the schedule-bound circuit: compile (circom --O2), development Groth16 setup, export vkey.json
// and circuitId.txt. docs/technical-doc.md §5.11, decisions D-31 and D-43.
//
// Usage: npm run build:circuits              the circuit the app ships (BOUND_CIRCUIT in packages/core/src/config.ts)
//        npm run build:circuits -- parallel  the schedule-bound circuit (precedence only)
//        npm run build:circuits -- staffed   the staffing-aware circuit (P1 item 3, circuits/schedule_bound_staffed.circom)
//   Refuses when that circuit's ceremony marker exists (circuits/build/ceremony.json for parallel, ceremony_staffed.json for
//   staffed): its pinned key then came from a multi-party ceremony (`npm run ceremony -- install`) and this script would
//   replace it with a development key. `-- --development` overrides that on purpose and deletes that marker, so the tree
//   never claims a ceremony for a key that did not come from one.
//   CIRCOM_BIN   path to the circom binary (default: circuits/bin/circom[.exe], else `circom` on PATH)
//
// Inputs you must provide (both git-ignored; the script checks them and says where to get them):
//   circom 2.2.3          Windows: https://github.com/iden3/circom/releases/download/v2.2.3/circom-windows-amd64.exe
//                         saved as circuits/bin/circom.exe, SHA-256 e43f132e...d185e1 (checked here).
//                         Linux/macOS: circom-linux-amd64 / circom-macos-amd64 saved as circuits/bin/circom.
//   powers of tau 2^17    circuits/ptau/powersOfTau28_hez_final_17.ptau (SHA-256 checked here).
//
// Outputs in circuits/build/ (generated; only the vkey and circuitId files are committed):
//   parallel: schedule_bound.wasm, schedule_bound_final.zkey, vkey.json, circuitId.txt (SHA-256 hex of vkey.json bytes).
//   staffed:  schedule_bound_staffed.wasm, schedule_bound_staffed_final.zkey, vkey_staffed.json, circuitId_staffed.txt.
//
// DEVELOPMENT SETUP ONLY: one contribution made on this machine. Not production-secure.
// Node built-ins are imported explicitly (not used as globals) so eslint.config.js needs no Node globals block.
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as snarkjs from 'snarkjs';
import { circuitFiles, shippedCircuit } from './circuits.mjs';

const CIRCOM_VERSION = 'circom compiler 2.2.3';
const CIRCOM_SHA256 = { win32: 'e43f132ee6f0aa79b705beceb59c2a7e6a54d7bdeab917ca34e9fc1951d185e1' };
const PTAU_URL = 'https://circom.info/powersOfTau28_hez_final_17.ptau';
const PTAU_SHA256 = '6b662a324867139fb1a20a324d90b6ff61856dfb23f59326909f14b0e2483ae0';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Relative paths with cwd = repo root: the repository path may contain spaces.
const rel = (...p) => path.posix.join('circuits', ...p);
const abs = (r) => path.join(root, r);
// Each circuit: its main file, the name of its proving files, its committed verification key and id (scripts/circuits.mjs).
// With no name, the circuit the app ships (BOUND_CIRCUIT in packages/core/src/config.ts).
let which;
let C;
try {
  which = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? shippedCircuit(root);
  C = circuitFiles(which);
} catch (e) {
  console.error(`build:circuits FAILED: ${e instanceof Error ? e.message : String(e)}.`);
  process.exit(1);
}
const MAIN = rel(`${C.main}.circom`);
const WORK = rel('build', which === 'parallel' ? 'work' : `work-${which}`);
const PTAU = rel('ptau', 'powersOfTau28_hez_final_17.ptau');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const fail = (msg) => {
  console.error(`build:circuits FAILED: ${msg}`);
  process.exit(1);
};
const step = async (label, fn) => {
  const t = performance.now();
  const value = await fn();
  console.log(`  ${label}: ${((performance.now() - t) / 1000).toFixed(1)} s`);
  return value;
};

console.log(`Veil schedule-bound circuit build (${which}): development setup — not production-secure.`);

// 0. Never replace a ceremony key by accident (docs/plans/p2-ceremony-switch.md §5.5). Each circuit has its own marker
//    (ceremony.json for the parallel circuit, ceremony_staffed.json for the staffed one), written by `ceremony install`;
//    building one circuit never touches the other's key or marker.
const CEREMONY = rel('build', C.marker);
const development = process.argv.includes('--development');
if (fs.existsSync(abs(CEREMONY)) && !development) {
  fail(`${CEREMONY} exists: the pinned key came from a multi-party ceremony, and this script would replace it with a single-party development key. Run with -- --development only if that is what you want.`);
}

// 1. Compiler
const local = abs(rel('bin', process.platform === 'win32' ? 'circom.exe' : 'circom'));
const circom = process.env.CIRCOM_BIN || (fs.existsSync(local) ? local : 'circom');
let version;
try {
  version = execFileSync(circom, ['--version'], { encoding: 'utf8' }).trim();
} catch {
  fail(`cannot run the circom compiler (${circom}). Put circom 2.2.3 at circuits/bin/ or set CIRCOM_BIN. See the header of scripts/build-circuits.mjs.`);
}
if (version !== CIRCOM_VERSION) fail(`expected "${CIRCOM_VERSION}", got "${version}". The circuit identifier depends on the compiler.`);
if (fs.existsSync(circom)) {
  const hash = sha256(fs.readFileSync(circom));
  const expected = CIRCOM_SHA256[process.platform];
  if (expected && hash !== expected) fail(`circom binary SHA-256 ${hash} does not match ${expected}.`);
  console.log(`  compiler: ${version}, SHA-256 ${hash}`);
}

// 2. Powers of tau
if (!fs.existsSync(abs(PTAU))) {
  fail(`missing ${PTAU}.\n  Download ${PTAU_URL} (144 MB) to that path.\n  Expected SHA-256 ${PTAU_SHA256}.`);
}
const ptauHash = sha256(fs.readFileSync(abs(PTAU)));
if (ptauHash !== PTAU_SHA256) fail(`${PTAU} SHA-256 is ${ptauHash}, expected ${PTAU_SHA256}.`);
console.log(`  ptau: SHA-256 verified`);

// 3. Compile. --O2 removes all linear constraints (the default --O1 leaves ~54k of them at 64/128).
fs.rmSync(abs(WORK), { recursive: true, force: true });
fs.mkdirSync(abs(WORK), { recursive: true });
const compileOut = await step('compile (--O2)', () =>
  execFileSync(circom, [MAIN, '--O2', '--r1cs', '--wasm', '--sym', '-l', 'node_modules', '-o', WORK], {
    cwd: root,
    encoding: 'utf8',
  }),
);
const r1cs = path.posix.join(WORK, `${C.main}.r1cs`);
const info = await snarkjs.r1cs.info(abs(r1cs));
const nonLinear = compileOut.match(/non-linear constraints: (\d+)/)?.[1];
console.log(`  constraints: ${info.nConstraints} (circom reports ${nonLinear} non-linear), public inputs ${info.nPubInputs}`);
if (info.nPubInputs !== 4) fail(`expected 4 public inputs, found ${info.nPubInputs}.`);

// 4. Development setup: phase 2 from the Hermez ptau plus one contribution with fresh entropy.
const zkey0 = path.posix.join(WORK, `${C.out}_0.zkey`);
const zkey = rel('build', `${C.out}_final.zkey`);
await step('groth16 setup (newZKey)', () => snarkjs.zKey.newZKey(abs(r1cs), abs(PTAU), abs(zkey0)));
await step('contribution', () =>
  snarkjs.zKey.contribute(abs(zkey0), abs(zkey), 'veil development setup', randomBytes(32).toString('hex')),
);
fs.rmSync(abs(zkey0));

// 5. Outputs
const wasm = rel('build', `${C.out}.wasm`);
fs.copyFileSync(abs(path.posix.join(WORK, `${C.main}_js`, `${C.main}.wasm`)), abs(wasm));
const vkey = await snarkjs.zKey.exportVerificationKey(abs(zkey));
const vkeyBytes = Buffer.from(JSON.stringify(vkey, null, 2) + '\n');
fs.writeFileSync(abs(rel('build', C.vkey)), vkeyBytes);
const circuitId = sha256(vkeyBytes);
fs.writeFileSync(abs(rel('build', C.id)), circuitId);
if (development) fs.rmSync(abs(CEREMONY), { force: true }); // the key is no longer the ceremony's

const mb = (f) => (fs.statSync(abs(f)).size / 1e6).toFixed(1);
console.log(`  ${wasm} ${mb(wasm)} MB, ${zkey} ${mb(zkey)} MB`);
console.log(`circuitId ${circuitId}`);
console.log('Done. development setup — not production-secure: never ship this zkey as a production key.');
// snarkjs leaves its curve worker threads running, so Node would not exit by itself (seen 2026-12-18: the staffed build
// printed "Done." and then sat for 20 minutes). Everything is written by now.
process.exit(0);
