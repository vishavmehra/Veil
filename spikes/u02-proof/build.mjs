// Compile, dev-setup and Node-benchmark the schedule-bound circuit.
// Usage: node build.mjs [sizes...]   (default: 16 32 64; MAX_EDGES = 2 * MAX_TASKS)
// Writes artefacts to build/ and numbers to results/node.json.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import * as snarkjs from 'snarkjs';
import { makeInput } from './input.mjs';

const PTAU = 'ptau/powersOfTau28_hez_final_17.ptau';
const CIRCOM = process.platform === 'win32' ? 'bin/circom.exe' : 'bin/circom';
const RUNS = 3;
const sizes = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [16, 32, 64];

const time = async (fn) => {
  const t = performance.now();
  const value = await fn();
  return [value, performance.now() - t];
};
const mb = (file) => +(fs.statSync(file).size / 1e6).toFixed(2);

fs.mkdirSync('build', { recursive: true });
fs.mkdirSync('results', { recursive: true });
const resultsFile = 'results/node.json';
const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : {};

for (const n of sizes) {
  const name = `schedule_${n}`;
  const b = `build/${name}`;
  fs.writeFileSync(
    `${b}.circom`,
    `pragma circom 2.1.6;\ninclude "../circuits/schedule.circom";\n` +
      `component main {public [commitment, milestoneIdx, boundDays]} = ScheduleBound(${n}, ${2 * n});\n`,
  );

  const [out, compileMs] = await time(() =>
    execFileSync(CIRCOM, [`${b}.circom`, '--r1cs', '--wasm', '--sym', '--O2', '-l', 'node_modules', '-o', 'build'], {
      encoding: 'utf8',
    }),
  );
  const grab = (label) => Number(out.match(new RegExp(`(^|[^-])${label}: (\\d+)`, 'm'))[2]);
  const r1cs = await snarkjs.r1cs.info(`${b}.r1cs`);

  const [, newZKeyMs] = await time(() => snarkjs.zKey.newZKey(`${b}.r1cs`, PTAU, `${b}_0.zkey`));
  const [, contributeMs] = await time(() =>
    snarkjs.zKey.contribute(`${b}_0.zkey`, `${b}.zkey`, 'veil spike u02 (development setup)', randomBytes(32).toString('hex')),
  );
  fs.unlinkSync(`${b}_0.zkey`);
  const vkey = await snarkjs.zKey.exportVerificationKey(`${b}.zkey`);
  fs.writeFileSync(`${b}_vkey.json`, JSON.stringify(vkey, null, 1));

  const input = makeInput(n, 2 * n);
  fs.writeFileSync(`build/input_${n}.json`, JSON.stringify(input));

  const proveMs = [];
  const verifyMs = [];
  for (let r = 0; r < RUNS; r++) {
    const [{ proof, publicSignals }, ms] = await time(() =>
      snarkjs.groth16.fullProve(input, `${b}_js/${name}.wasm`, `${b}.zkey`),
    );
    const [ok, vms] = await time(() => snarkjs.groth16.verify(vkey, publicSignals, proof));
    if (!ok) throw new Error(`proof for ${n} did not verify`);
    proveMs.push(Math.round(ms));
    verifyMs.push(Math.round(vms));
  }

  results[n] = {
    maxTasks: n,
    maxEdges: 2 * n,
    nonLinearConstraints: grab('non-linear constraints'),
    linearConstraints: grab('linear constraints'),
    wires: grab('wires'),
    r1csConstraints: r1cs.nConstraints,
    domainSize: 2 ** Math.ceil(Math.log2(r1cs.nConstraints + r1cs.nPubInputs + r1cs.nOutputs + 1)),
    compileMs: Math.round(compileMs),
    setupMs: { newZKey: Math.round(newZKeyMs), contribute: Math.round(contributeMs) },
    sizesMB: { wasm: mb(`${b}_js/${name}.wasm`), zkey: mb(`${b}.zkey`), r1cs: mb(`${b}.r1cs`) },
    nodeProveMs: proveMs,
    nodeVerifyMs: verifyMs,
  };
  console.log(JSON.stringify(results[n]));
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
}
process.exit(0); // snarkjs keeps worker threads alive
