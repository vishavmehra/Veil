// Phase-2 ceremony commands for the schedule-bound circuit (docs/plans/p2-production-proof.md §3).
// Thin wrappers over snarkjs 0.8.0's JS API (checked against node_modules/snarkjs/src, see the plan §4) plus the file
// bookkeeping. The rules about what a transcript must contain live, pure, in transcript.mjs.
//
// Nothing here touches circuits/build/ (the live circuit's committed key) or any pin. A ceremony lives in its own folder.
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import * as snarkjs from 'snarkjs';
import {
  PRODUCTION_POLICY,
  attestationText,
  checkTranscript,
  contributionCount,
  isClosed,
  newTranscript,
  normalizeBeaconHex,
  parseVerifyLog,
  tipOf,
  validContributorName,
  withFinal,
  withStep,
} from './transcript.mjs';

// Copied from scripts/build-circuits.mjs, which is the source of truth (it has no exports to import).
export const CIRCOM_VERSION = 'circom compiler 2.2.3';
export const CIRCOM_SHA256 = { win32: 'e43f132ee6f0aa79b705beceb59c2a7e6a54d7bdeab917ca34e9fc1951d185e1' };

/** The phase 1 file the live circuit was built from. Hashes: p2-production-proof.md §3.2. */
export const PTAU = {
  file: 'powersOfTau28_hez_final_17.ptau',
  sha256: '6b662a324867139fb1a20a324d90b6ff61856dfb23f59326909f14b0e2483ae0',
  /** The "hash" column of the snarkjs 0.8.0 README table, BLAKE2b-512. */
  blake2b512: '6247a3433948b35fbfae414fa5a9355bfb45f56efa7ab4929e669264a0258976741dfbe3288bfb49828e5df02c2e633df38d2245e30162ae7e3bcca5b8b49345',
  source:
    'https://circom.info/powersOfTau28_hez_final_17.ptau, published BLAKE2b-512 6247a3433948b35fbfae414fa5a9355bfb45f56efa7ab4929e669264a0258976741dfbe3288bfb49828e5df02c2e633df38d2245e30162ae7e3bcca5b8b49345 (snarkjs 0.8.0 README)',
};

const TRANSCRIPT_FILE = 'ceremony.json';
const R1CS_FILE = 'circuit.r1cs';
const zkeyName = (index) => `circuit_${String(index).padStart(4, '0')}.zkey`;

export const sha256Bytes = (buf) => createHash('sha256').update(buf).digest('hex');
export const sha256File = (p) => sha256Bytes(fs.readFileSync(p));
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const nameKey = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

/** A snarkjs logger that keeps what it is told, by level. `info` carries what `zkey verify` reports. */
export function captureLog() {
  const out = { info: [], warn: [], error: [] };
  const logger = {
    debug() {},
    info: (m) => out.info.push(String(m)),
    warn: (m) => out.warn.push(String(m)),
    error: (m) => out.error.push(String(m)),
  };
  return { logger, out };
}

const fail = (msg) => {
  throw new Error(msg);
};
const failWith = (what, errors) => fail(`${what}:\n${errors.map((e) => `  [${e.rule}] ${e.message}`).join('\n')}`);

// ---------------------------------------------------------------------------------------------------------------------
// Compiler

/** The circom binary: CIRCOM_BIN, else circuits/bin/circom(.exe) under `root`, else `circom` on PATH. Same rule as build-circuits. */
export function findCircom(root) {
  const local = path.join(root, 'circuits', 'bin', process.platform === 'win32' ? 'circom.exe' : 'circom');
  return process.env['CIRCOM_BIN'] || (fs.existsSync(local) ? local : 'circom');
}

/**
 * Compile `main` (a path relative to `root`) with --O2 into `outDir` (relative to `root`; circom is run with cwd = root and
 * relative paths because the repository path may contain spaces, as in build-circuits). Returns the r1cs and wasm paths.
 */
export function compileCircuit({ root, main, outDir, circom = findCircom(root), log = () => {} }) {
  let version;
  try {
    version = execFileSync(circom, ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    return fail(`cannot run the circom compiler (${circom}). Put circom 2.2.3 at circuits/bin/ or set CIRCOM_BIN (header of scripts/build-circuits.mjs).`);
  }
  if (version !== CIRCOM_VERSION) fail(`expected "${CIRCOM_VERSION}", got "${version}". The circuit depends on the compiler.`);
  if (fs.existsSync(circom)) {
    const expected = CIRCOM_SHA256[process.platform];
    const got = sha256File(circom);
    if (expected && got !== expected) fail(`circom binary SHA-256 ${got} does not match ${expected}.`);
  }
  fs.mkdirSync(path.join(root, outDir), { recursive: true });
  execFileSync(circom, [main, '--O2', '--r1cs', '--wasm', '-l', 'node_modules', '-o', outDir], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const base = path.basename(main, '.circom');
  const r1cs = path.join(root, outDir, `${base}.r1cs`);
  const wasm = path.join(root, outDir, `${base}_js`, `${base}.wasm`);
  log(`compiled ${main}: r1cs ${sha256File(r1cs)}, wasm ${sha256File(wasm)}`);
  return { r1cs, wasm };
}

// ---------------------------------------------------------------------------------------------------------------------
// snarkjs wrappers

/**
 * Verify `zkey` and read what snarkjs reports. With `init` (a zkey with no contributions that is trusted) only the cheap half
 * runs; without it snarkjs rebuilds the init key from r1cs + ptau first (`verifyFromR1cs`), which is the from-scratch check
 * and costs one `newZKey`. Returns { ok: false } when snarkjs says the key is invalid, else { ok: true, verify }.
 */
export async function verifyZkey({ r1cs, ptau, zkey, init }) {
  const cap = captureLog();
  const ok = init ? await snarkjs.zKey.verifyFromInit(init, ptau, zkey, cap.logger) : await snarkjs.zKey.verifyFromR1cs(r1cs, ptau, zkey, cap.logger);
  if (ok !== true) return { ok: false, errors: cap.out.error };
  return { ok: true, verify: parseVerifyLog(cap.out.info), warnings: cap.out.warn };
}

/** vkey.json exactly as build-circuits writes it, and its SHA-256 (the circuit id). Throws on a key with no contribution. */
export async function exportVkey(zkey) {
  const vkey = await snarkjs.zKey.exportVerificationKey(zkey);
  const bytes = Buffer.from(JSON.stringify(vkey, null, 2) + '\n');
  return { bytes, circuitId: sha256Bytes(bytes) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Files

export function readTranscript(dir) {
  const file = path.join(dir, TRANSCRIPT_FILE);
  if (!fs.existsSync(file)) fail(`no ${TRANSCRIPT_FILE} in ${dir}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeTranscript(dir, t) {
  const file = path.join(dir, TRANSCRIPT_FILE);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(t, null, 2) + '\n');
  fs.renameSync(tmp, file); // a half-written transcript is never left in place
}

function checkPolicyArg(policy) {
  const ok =
    Number.isInteger(policy?.minContributors) &&
    policy.minContributors >= 1 &&
    Number.isInteger(policy?.minBeaconIterationsExp) &&
    policy.minBeaconIterationsExp >= 10 &&
    policy.minBeaconIterationsExp <= 63 &&
    typeof policy?.beaconRule === 'string' &&
    policy.beaconRule.trim() !== '';
  if (!ok) fail('policy needs minContributors (>= 1), minBeaconIterationsExp (10 to 63) and beaconRule (how the beacon is fixed in advance)');
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands

/** Start a ceremony in `dir`: copy the r1cs, build the init key (no contributions), write the first transcript. */
export async function initCeremony({ dir, r1cs, ptau, circuitName = 'schedule_bound', policy, ptauMeta = PTAU, now = () => new Date(), log = () => {} }) {
  checkPolicyArg(policy);
  if (fs.existsSync(path.join(dir, TRANSCRIPT_FILE))) fail(`${dir} already holds a ceremony`);
  const ptauSha = sha256File(ptau);
  if (ptauSha !== ptauMeta.sha256) fail(`${ptau} SHA-256 is ${ptauSha}, expected ${ptauMeta.sha256}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(r1cs, path.join(dir, R1CS_FILE));
  const cap = captureLog();
  const out = path.join(dir, zkeyName(0));
  const made = await snarkjs.zKey.newZKey(path.join(dir, R1CS_FILE), ptau, out, cap.logger);
  if (!(made instanceof Uint8Array)) fail(`zkey new failed: ${cap.out.error.join('; ') || 'no reason given'}`);
  const t = newTranscript({
    circuitName,
    r1cs: { file: R1CS_FILE, sha256: sha256File(path.join(dir, R1CS_FILE)) },
    ptau: { file: ptauMeta.file, sha256: ptauSha, source: ptauMeta.source },
    policy,
    initStep: { file: zkeyName(0), sha256: sha256File(out), at: now().toISOString() },
  });
  writeTranscript(dir, t);
  log(`init: ${zkeyName(0)} sha256 ${t.steps[0].sha256}`);
  return t;
}

/**
 * What every step does first: read the transcript, refuse a closed ceremony, check the input key is the one the transcript
 * ends with, and (unless `verifyInput` is 'none') verify the whole chain so far and that it is the chain the transcript
 * lists. snarkjs does not verify the previous contributions itself (README step 16).
 * verifyInput: 'scratch' rebuilds the init key from r1cs + ptau (a contributor's default), 'init' trusts circuit_0000.zkey
 * in the folder (cheap; for the coordinator and rehearsals), 'none' skips it.
 */
async function prepareStep({ dir, ptau, expectPtauSha256, verifyInput, log }) {
  const t = readTranscript(dir);
  if (isClosed(t)) fail('the ceremony is closed: a beacon has been applied');
  const tip = tipOf(t);
  const tipPath = path.join(dir, tip.file);
  const measured = {
    ptauSha256: sha256File(ptau),
    r1csSha256: sha256File(path.join(dir, t.circuit.r1cs.file)),
    zkeySha256: sha256File(tipPath),
  };
  if (measured.zkeySha256 !== tip.sha256) fail(`${tip.file} is not the key the transcript ends with (SHA-256 ${measured.zkeySha256})`);
  let verify;
  if (verifyInput === 'none') log('WARNING: the input key was not verified');
  else {
    const init = verifyInput === 'init' ? path.join(dir, t.steps[0].file) : undefined;
    if (init && sha256File(init) !== t.steps[0].sha256) fail('circuit_0000.zkey is not the init key the transcript lists');
    const v = await verifyZkey({ r1cs: path.join(dir, t.circuit.r1cs.file), ptau, zkey: tipPath, init });
    if (!v.ok) fail(`zkey verify rejected ${tip.file}: ${v.errors.join('; ') || 'see its output'}`);
    verify = v.verify;
  }
  const r = checkTranscript(t, verify ? { ...measured, verify } : measured, { partial: true, expectPtauSha256 });
  if (!r.ok) failWith('the transcript so far does not match the key', r.errors);
  return { t, tip, tipPath };
}

function nextFile(dir, t) {
  const index = t.steps.length;
  const file = zkeyName(index);
  const out = path.join(dir, file);
  if (fs.existsSync(out)) fail(`${out} already exists`);
  return { index, file, out };
}

/** One contributor's step. `entropy` is extra text mixed in; snarkjs adds 64 random bytes of its own. */
export async function contribute({ dir, ptau, name, entropy = '', expectPtauSha256 = PTAU.sha256, verifyInput = 'scratch', now = () => new Date(), log = () => {} }) {
  if (!validContributorName(name)) fail('name: 1 to 64 characters, letters, digits, space and . _ @ \' ( ) + - only, starting with a letter or digit');
  const { t, tip, tipPath } = await prepareStep({ dir, ptau, expectPtauSha256, verifyInput, log });
  if (t.steps.some((s) => s.type !== 'init' && nameKey(s.name) === nameKey(name))) fail(`the name "${name}" is already in the ceremony`);
  const { index, file, out } = nextFile(dir, t);
  const extra = randomBytes(32).toString('hex') + (entropy ? `:${entropy}` : '');
  const hash = await snarkjs.zKey.contribute(tipPath, out, name, extra);
  const t2 = withStep(t, {
    type: 'contribution',
    name,
    file,
    inputSha256: tip.sha256,
    sha256: sha256File(out),
    contributionHash: hex(hash),
    at: now().toISOString(),
  });
  const text = attestationText(t2, index);
  writeTranscript(dir, t2);
  fs.writeFileSync(path.join(dir, `attestation-${String(index).padStart(4, '0')}.txt`), text);
  log(text);
  return { transcript: t2, attestation: text };
}

/**
 * The coordinator's side of an independent contributor (p2-ceremony-switch.md §3.2). `handoff` copies into `out` only what a
 * contributor needs on their own machine: the transcript, the r1cs and the latest key (plus the init key when `withInit`,
 * so a contributor who trusts it may verify from it; the default is that they verify from scratch and need no init key).
 */
export function handoff({ dir, out, withInit = false }) {
  const t = readTranscript(dir);
  if (isClosed(t)) fail('the ceremony is closed: a beacon has been applied');
  if (fs.existsSync(out) && fs.readdirSync(out).length > 0) fail(`${out} is not empty`);
  fs.mkdirSync(out, { recursive: true });
  const files = [TRANSCRIPT_FILE, t.circuit.r1cs.file, tipOf(t).file];
  if (withInit && t.steps.length > 1) files.push(t.steps[0].file);
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(out, f));
  return files;
}

/**
 * Take one contributor's returned folder (`from`) into the coordinator's folder (`dir`), after checking it: the returned
 * transcript is the coordinator's own plus exactly one contribution (no earlier step rewritten), the new key is the file it
 * names, and `zkey verify` of the new key (from scratch, or from the coordinator's own init key with verifyMode 'init')
 * reads back exactly the chain the transcript lists. A contributor who restarted from an older key, dropped someone,
 * or renamed a step is refused here, before the next contributor builds on it. Writes nothing unless every check passes.
 */
export async function acceptContribution({ dir, from, ptau, expectPtauSha256 = PTAU.sha256, verifyMode = 'scratch', log = () => {} }) {
  const mine = readTranscript(dir);
  const theirs = readTranscript(from);
  if (isClosed(mine)) fail('the ceremony is closed: a beacon has been applied');
  const { steps: mySteps, ...myHeader } = mine;
  const { steps: theirSteps, ...theirHeader } = theirs;
  if (!isDeepStrictEqual(myHeader, theirHeader)) fail('the returned transcript changes the circuit, phase 1 file or policy');
  if (!Array.isArray(theirSteps) || theirSteps.length !== mySteps.length + 1) fail(`the returned transcript should hold ${mySteps.length + 1} steps, it holds ${theirSteps?.length}`);
  if (!isDeepStrictEqual(theirSteps.slice(0, -1), mySteps)) fail('the returned transcript rewrites an earlier step');
  const step = tipOf(theirs);
  if (step.type !== 'contribution') fail('the returned step is not a contribution (the beacon is the coordinator\'s own step)');
  if (step.file !== zkeyName(mySteps.length)) fail(`the returned step should be ${zkeyName(mySteps.length)}, it names ${JSON.stringify(step.file)}`);
  const file = path.join(from, step.file);
  const into = path.join(dir, step.file);
  if (!fs.existsSync(file)) fail(`the returned folder has no ${step.file}`);
  if (fs.existsSync(into)) fail(`${into} already exists`);
  const measured = { ptauSha256: sha256File(ptau), r1csSha256: sha256File(path.join(dir, mine.circuit.r1cs.file)), zkeySha256: sha256File(file) };
  const init = verifyMode === 'init' ? path.join(dir, mine.steps[0].file) : undefined;
  if (init && sha256File(init) !== mine.steps[0].sha256) fail('circuit_0000.zkey is not the init key the transcript lists');
  const v = await verifyZkey({ r1cs: path.join(dir, mine.circuit.r1cs.file), ptau, zkey: file, init });
  if (!v.ok) fail(`zkey verify rejected ${step.file}: ${v.errors.join('; ') || 'see its output'}`);
  const r = checkTranscript(theirs, { ...measured, verify: v.verify }, { partial: true, expectPtauSha256 });
  if (!r.ok) failWith(`the returned contribution of "${step.name}" is refused`, r.errors);
  fs.copyFileSync(file, into);
  const attestation = `attestation-${String(theirSteps.length - 1).padStart(4, '0')}.txt`;
  fs.writeFileSync(path.join(dir, attestation), attestationText(theirs, theirSteps.length - 1)); // rebuilt from the checked transcript, not copied
  writeTranscript(dir, theirs);
  log(`accepted step ${theirSteps.length - 1}: ${step.name}, contribution hash ${step.contributionHash}`);
  return { transcript: theirs, step };
}

/** The closing step: a random beacon fixed in advance. Refused before the declared number of contributions. */
export async function applyBeacon({ dir, ptau, beaconHex, beaconSource, iterationsExp, name = 'Final beacon', expectPtauSha256 = PTAU.sha256, verifyInput = 'scratch', now = () => new Date(), log = () => {} }) {
  const value = normalizeBeaconHex(beaconHex);
  if (value === undefined) fail('beacon value: lowercase or uppercase hex, even length, 1 to 255 bytes');
  if (typeof beaconSource !== 'string' || beaconSource.trim() === '') fail('beacon source: say where the value came from (block hash, round number, date)');
  if (!Number.isInteger(iterationsExp) || iterationsExp < 10 || iterationsExp > 63) fail('iterations exponent: an integer from 10 to 63');
  if (!validContributorName(name)) fail('name: see contribute');
  const { t, tip, tipPath } = await prepareStep({ dir, ptau, expectPtauSha256, verifyInput, log });
  if (contributionCount(t) < t.policy.minContributors) fail(`${contributionCount(t)} contributions so far, the policy requires ${t.policy.minContributors} before the beacon`);
  if (iterationsExp < t.policy.minBeaconIterationsExp) fail(`exponent ${iterationsExp} is below the policy's ${t.policy.minBeaconIterationsExp}`);
  if (t.steps.some((s) => s.type !== 'init' && nameKey(s.name) === nameKey(name))) fail(`the name "${name}" is already in the ceremony`);
  const { index, file, out } = nextFile(dir, t);
  const cap = captureLog();
  const hash = await snarkjs.zKey.beacon(tipPath, out, name, value, iterationsExp, cap.logger);
  if (!(hash instanceof Uint8Array)) fail(`zkey beacon failed: ${cap.out.error.join('; ') || 'no reason given'}`);
  const t2 = withStep(t, {
    type: 'beacon',
    name,
    file,
    inputSha256: tip.sha256,
    sha256: sha256File(out),
    contributionHash: hex(hash),
    beaconHash: value,
    beaconSource: beaconSource.trim(),
    numIterationsExp: iterationsExp,
    at: now().toISOString(),
  });
  const text = attestationText(t2, index);
  writeTranscript(dir, t2);
  fs.writeFileSync(path.join(dir, `attestation-${String(index).padStart(4, '0')}.txt`), text);
  log(text);
  return { transcript: t2, attestation: text };
}

/** What a verifier measures from files: hashes, `zkey verify`, the exported key. The expensive part, done once per command. */
async function measure({ dir, ptau, transcript, verifyMode }) {
  const tip = tipOf(transcript);
  const tipPath = path.join(dir, tip.file);
  const r1csPath = path.join(dir, transcript.circuit.r1cs.file);
  const observed = { ptauSha256: sha256File(ptau), r1csSha256: sha256File(r1csPath), zkeySha256: sha256File(tipPath) };
  const errors = [];
  for (const s of transcript.steps) {
    const p = path.join(dir, s.file);
    if (fs.existsSync(p) && sha256File(p) !== s.sha256) errors.push({ rule: 'observed', message: `${s.file} does not match its SHA-256 in the transcript` });
  }
  const init = verifyMode === 'init' ? path.join(dir, transcript.steps[0].file) : undefined;
  if (init && sha256File(init) !== transcript.steps[0].sha256) errors.push({ rule: 'observed', message: 'the init key is not the one in the transcript' });
  const v = await verifyZkey({ r1cs: r1csPath, ptau, zkey: tipPath, init });
  if (!v.ok) {
    errors.push({ rule: 'observed', message: `zkey verify rejected ${tip.file}: ${v.errors.join('; ') || 'see its output'}` });
    return { errors, observed };
  }
  observed.verify = v.verify;
  const vkey = await exportVkey(tipPath);
  observed.circuitId = vkey.circuitId;
  return { errors, observed, vkey };
}

/**
 * Close the books: verify the final key, export vkey.json, add the `final` section. Needs a beacon step. Writes
 * `vkey.json` and the transcript only if every check passes. `policy` defaults to the production floors.
 */
export async function finalizeCeremony({ dir, ptau, expectPtauSha256 = PTAU.sha256, policy = PRODUCTION_POLICY, verifyMode = 'scratch', log = () => {} }) {
  const t = readTranscript(dir);
  if (!isClosed(t)) fail('apply the beacon first');
  if (t.final) fail('this ceremony is already finalized');
  const m = await measure({ dir, ptau, transcript: t, verifyMode });
  if (!m.vkey) failWith('final key rejected', m.errors);
  const final = { zkeySha256: tipOf(t).sha256, circuitHash: m.observed.verify.circuitHash, circuitId: m.vkey.circuitId };
  const t2 = withFinal(t, final);
  const checked = checkTranscript(t2, m.observed, { policy, expectPtauSha256 });
  const errors = [...m.errors, ...checked.errors];
  if (errors.length > 0) failWith('the finished ceremony does not pass the check', errors);
  fs.writeFileSync(path.join(dir, 'vkey.json'), m.vkey.bytes);
  writeTranscript(dir, t2);
  log(`finalized: circuitId ${final.circuitId}`);
  return { transcript: t2, circuitId: final.circuitId };
}

/**
 * The auditor's command. Reads only; writes nothing. Recomputes from r1cs + ptau + the final key + the transcript:
 * file hashes, `zkey verify` (from scratch by default), the exported vkey (and that `vkey.json` is byte-identical), the pure check.
 */
export async function verifyCeremony({ dir, ptau, expectPtauSha256 = PTAU.sha256, policy = PRODUCTION_POLICY, verifyMode = 'scratch', log = () => {} }) {
  const t = readTranscript(dir);
  const m = await measure({ dir, ptau, transcript: t, verifyMode });
  const errors = [...m.errors, ...checkTranscript(t, m.observed, { policy, expectPtauSha256 }).errors];
  if (m.vkey) {
    const vkeyPath = path.join(dir, 'vkey.json');
    if (!fs.existsSync(vkeyPath) || !fs.readFileSync(vkeyPath).equals(m.vkey.bytes)) errors.push({ rule: 'observed', message: 'vkey.json is missing or is not byte-identical to the key exported from the final zkey' });
  }
  const ok = errors.length === 0;
  log(ok ? `ceremony OK: ${contributionCount(t)} contributions and a beacon, circuitId ${m.vkey?.circuitId}` : `ceremony REJECTED:\n${errors.map((e) => `  [${e.rule}] ${e.message}`).join('\n')}`);
  return { ok, errors, transcript: t, circuitId: m.vkey?.circuitId };
}
