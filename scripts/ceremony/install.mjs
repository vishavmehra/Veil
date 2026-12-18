// The switch (docs/plans/p2-ceremony-switch.md §5): install the key of a finished, verified ceremony in the app.
//
// `installCeremonyKey` changes, under `root` and nowhere else, for one circuit (`circuit`, default the one the app ships,
// BOUND_CIRCUIT; names from scripts/circuits.mjs, shown here for parallel / staffed):
//   circuits/build/schedule_bound[_staffed]_final.zkey   the ceremony's final key (git-ignored)
//   circuits/build/schedule_bound[_staffed].wasm         the witness generator from the same compile as the ceremony's
//                                                        r1cs (git-ignored)
//   circuits/build/vkey[_staffed].json                   the ceremony's vkey, byte for byte (committed)
//   circuits/build/circuitId[_staffed].txt               its SHA-256, no trailing newline (committed)
//   circuits/build/ceremony[_staffed].json               the transcript: the record of where the key came from, and the
//                                                        marker that makes `npm run build:circuits` refuse to overwrite it
//   src/store/vkey.ts                                    PINNED_CIRCUIT_ID / PINNED_STAFFED_CIRCUIT_ID, the id the backend
//                                                        accepts for that circuit
//   static/shared/prover-assets.ts and static/veil/public/prover/*   through stageProverAssets (the browser's pins)
// The open verifier page (verifier/) reads circuits/build/circuitId*.txt and vkey*.json at build time, so it follows.
//
// It refuses, before writing anything, unless the ceremony passes `verifyCeremony` (production floors unless a test says
// otherwise), the compiled r1cs next to the wasm is the ceremony's r1cs, and the app stages that circuit
// (PROVER_FILES.circuit): the switch is for the circuit the browser proves with. A wasm that differs from the pinned one means
// the circuit changed: refused unless `allowCircuitChange` (gate G6). It does not touch any copy: the "not
// production-secure" label stays until the owner approves new words (switch doc §6), so the app never claims more than
// it has. A smaller true claim is the safe direction.
import fs from 'node:fs';
import path from 'node:path';
import { circuitFiles, shippedCircuit } from '../circuits.mjs';
import { stageProverAssets } from '../stage-prover-assets.mjs';
import { PTAU, sha256File, verifyCeremony } from './lib.mjs';
import { PRODUCTION_POLICY, contributionCount } from './transcript.mjs';

const WASM_PIN = /wasmSha256: '([0-9a-f]{64})'/;
const STAGED = /circuit: '([a-z]+)'/;

const fail = (msg) => {
  throw new Error(msg);
};
const readText = (p) => {
  if (!fs.existsSync(p)) fail(`missing ${p}`);
  return fs.readFileSync(p, 'utf8');
};

/** The r1cs and wasm a `ceremony compile --out <compiled>` (or circom) wrote: one .r1cs and its <base>_js/<base>.wasm. */
function compiledFiles(compiled) {
  const r1cs = fs.existsSync(compiled) ? fs.readdirSync(compiled).filter((f) => f.endsWith('.r1cs')) : [];
  if (r1cs.length !== 1) fail(`${compiled} should hold exactly one .r1cs (the output of ceremony compile), it holds ${r1cs.length}`);
  const base = path.basename(r1cs[0], '.r1cs');
  const wasm = path.join(compiled, `${base}_js`, `${base}.wasm`);
  if (!fs.existsSync(wasm)) fail(`missing ${wasm}`);
  return { r1cs: path.join(compiled, r1cs[0]), wasm };
}

export async function installCeremonyKey({
  root,
  dir,
  compiled,
  ptau,
  policy = PRODUCTION_POLICY,
  verifyMode = 'scratch',
  expectPtauSha256 = PTAU.sha256,
  allowCircuitChange = false,
  circuit = shippedCircuit(root),
  log = () => {},
}) {
  const c = circuitFiles(circuit);
  const assets = readText(path.join(root, 'static', 'shared', 'prover-assets.ts'));
  const staged = STAGED.exec(assets)?.[1];
  if (staged !== circuit) fail(`the app stages the ${staged ?? 'unknown'} circuit, not ${circuit}: install a ceremony key for the circuit the browser proves with (BOUND_CIRCUIT). Nothing was installed.`);
  const r = await verifyCeremony({ dir, ptau, policy, verifyMode, expectPtauSha256, log });
  if (!r.ok || r.circuitId === undefined) fail('the ceremony does not pass verify; nothing was installed');
  const t = r.transcript;
  const files = compiledFiles(compiled);
  if (sha256File(files.r1cs) !== t.circuit.r1cs.sha256) fail(`${files.r1cs} is not the r1cs of the ceremony, so its wasm is not either; nothing was installed`);

  const pin = new RegExp(`export const ${c.pin} = '([0-9a-f]{64})';`);
  const vkeyTsPath = path.join(root, 'src', 'store', 'vkey.ts');
  const vkeyTs = readText(vkeyTsPath);
  const previousCircuitId = pin.exec(vkeyTs)?.[1];
  if (previousCircuitId === undefined || vkeyTs.split(`export const ${c.pin} `).length !== 2) fail(`${vkeyTsPath}: no single ${c.pin} line`);
  const pinnedWasm = WASM_PIN.exec(assets)?.[1];
  const wasmSha256 = sha256File(files.wasm);
  if (wasmSha256 !== pinnedWasm && !allowCircuitChange)
    fail(`the compiled wasm ${wasmSha256} is not the pinned ${pinnedWasm}: the circuit or the compiler changed. Review that first (switch doc gate G6); pass --circuit-changed only then. Nothing was installed.`);

  const build = path.join(root, 'circuits', 'build');
  fs.mkdirSync(build, { recursive: true });
  const zkey = path.join(build, `${c.out}_final.zkey`);
  fs.copyFileSync(path.join(dir, t.steps[t.steps.length - 1].file), zkey);
  if (sha256File(zkey) !== t.final.zkeySha256) fail(`${zkey} changed while it was copied; run install again`);
  fs.copyFileSync(files.wasm, path.join(build, `${c.out}.wasm`));
  fs.copyFileSync(path.join(dir, 'vkey.json'), path.join(build, c.vkey));
  fs.writeFileSync(path.join(build, c.id), r.circuitId);
  fs.copyFileSync(path.join(dir, 'ceremony.json'), path.join(build, c.marker));
  fs.writeFileSync(vkeyTsPath, vkeyTs.replace(pin, `export const ${c.pin} = '${r.circuitId}';`));
  const restaged = stageProverAssets(root, circuit);
  if (restaged.vkeySha256 !== r.circuitId) fail('the staged vkey is not the ceremony vkey'); // cannot happen: the same bytes

  log(`installed (${circuit}): circuitId ${previousCircuitId} -> ${r.circuitId} (${contributionCount(t)} contributions and a beacon)`);
  return { circuit, circuitId: r.circuitId, previousCircuitId, wasmChanged: wasmSha256 !== pinnedWasm, zkeyParts: restaged.parts };
}
