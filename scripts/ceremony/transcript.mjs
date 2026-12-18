// Pure bookkeeping for a Veil phase-2 ceremony (docs/plans/p2-production-proof.md §3.4 and §3.5).
// No I/O, no clock, no crypto: every function takes what it needs, so the rules can be tested without snarkjs.
// The snarkjs and file work is in lib.mjs. This file decides whether a transcript and what was measured agree.

export const TRANSCRIPT_KIND = 'veil.ceremony/1';

/**
 * The floors an auditor applies on top of whatever a transcript declares about itself (PROPOSED numbers, owner decides:
 * p2-production-proof.md §3.7). `ceremony verify` uses these by default, so a rehearsal (beacon exponent 10) never passes.
 */
export const PRODUCTION_POLICY = Object.freeze({ minContributors: 3, minBeaconIterationsExp: 20 });

const SHA256 = /^[0-9a-f]{64}$/;
const HASH512 = /^[0-9a-f]{128}$/;
const BEACON_HEX = /^(?:[0-9a-f]{2}){1,255}$/; // snarkjs rejects 256 bytes or more, and an odd or non-hex string
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._@'()+-]{0,63}$/u; // one line, no ':' '#' or control characters
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/; // a bare file name: a transcript from elsewhere cannot point outside the folder
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const SEPARATOR = '-------------------------';
const WORDS = '\\t\\t[0-9a-f]{8}(?: [0-9a-f]{8}){3}';
const HASH_BLOCK = `${WORDS}(?:\\n${WORDS}){3}`;
const CONTRIBUTION_LINE = new RegExp(`^contribution #(\\d+) (.*):\\n(${HASH_BLOCK})$`);
const CIRCUIT_HASH_LINE = new RegExp(`^Circuit Hash: \\n(${HASH_BLOCK})$`);

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const isText = (x, max = 500) => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= max;
const nameKey = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

// snarkjs stores a name cut to 64 UTF-16 units (zkey_utils writeContribution), so a longer one would not read back as written.
export const validContributorName = (name) => typeof name === 'string' && name.length <= 64 && NAME.test(name) && name.trim() === name;

/** A beacon value as snarkjs wants it: lowercase hex, no 0x, even length, 1 to 255 bytes. Undefined if it is not one. */
export function normalizeBeaconHex(text) {
  if (typeof text !== 'string') return undefined;
  const t = text.trim().toLowerCase().replace(/^0x/, '');
  return BEACON_HEX.test(t) ? t : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Building a transcript (no mutation: each function returns a new object)

export function newTranscript({ circuitName, r1cs, ptau, policy, initStep }) {
  return { kind: TRANSCRIPT_KIND, v: 1, circuit: { name: circuitName, r1cs }, ptau, policy, steps: [{ type: 'init', ...initStep }] };
}

export const withStep = (t, step) => ({ ...t, steps: [...t.steps, step] });
export const withFinal = (t, final) => ({ ...t, final });
export const tipOf = (t) => t.steps[t.steps.length - 1];
export const isClosed = (t) => t.steps.some((s) => s.type === 'beacon');
export const contributionCount = (t) => t.steps.filter((s) => s.type === 'contribution').length;

/** What a contributor publishes on their own channel (p2-production-proof.md §3.6). */
export function attestationText(t, index) {
  const s = t.steps[index];
  if (!s || s.type === 'init') throw new Error(`step ${index} has no attestation`);
  const lines = [
    `Veil circuit ceremony (${t.kind}), circuit ${t.circuit.name}`,
    `step ${index}: ${s.type}`,
    `name: ${s.name}`,
    `date: ${s.at}`,
    `phase 1 file: ${t.ptau.file} sha256 ${t.ptau.sha256}`,
    `circuit r1cs sha256: ${t.circuit.r1cs.sha256}`,
    `input zkey sha256:  ${s.inputSha256}`,
    `output zkey sha256: ${s.sha256}`,
    `contribution hash:  ${s.contributionHash}`,
  ];
  if (s.type === 'beacon') lines.push(`beacon: ${s.beaconHash} (${s.beaconSource}), 2^${s.numIterationsExp} iterations`);
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading what `zkey verify` printed

/**
 * snarkjs 0.8.0 reports a verified key only through its logger (README: "prints the hashes of all the intermediary
 * results"). `messages` are the logger's `info` texts in order. The grammar is strict on purpose: contributions are
 * printed last first, numbered N..1, one block each, so a contributor name cannot add or hide a block.
 * Returns { circuitHash, contributions } with contributions oldest first. Throws on anything else.
 */
export function parseVerifyLog(messages) {
  const at = messages.findIndex((m) => m.startsWith('Circuit Hash: '));
  if (at < 0) throw new Error('verify log: no "Circuit Hash:" line');
  const circuitMatch = CIRCUIT_HASH_LINE.exec(messages[at]);
  if (!circuitMatch) throw new Error('verify log: malformed circuit hash');
  const blocks = [];
  let i = at + 1;
  while (i < messages.length) {
    if (messages[i] === 'ZKey Ok!') break;
    if (messages[i] !== SEPARATOR) throw new Error(`verify log: unexpected line ${JSON.stringify(messages[i].slice(0, 60))}`);
    i += 1;
    const m = CONTRIBUTION_LINE.exec(messages[i] ?? '');
    if (!m) {
      if (messages[i] === 'ZKey Ok!' || messages[i] === undefined) break; // the closing separator
      throw new Error('verify log: malformed contribution block');
    }
    const block = { number: Number(m[1]), name: m[2], contributionHash: hexOfWords(m[3]), type: 'contribution' };
    i += 1;
    if (messages[i]?.startsWith('Beacon generator: ')) {
      const exp = /^Beacon iterations Exp: (\d+)$/.exec(messages[i + 1] ?? '');
      if (!exp) throw new Error('verify log: beacon block without its iterations line');
      block.type = 'beacon';
      block.beaconHash = messages[i].slice('Beacon generator: '.length);
      block.numIterationsExp = Number(exp[1]);
      i += 2;
    }
    blocks.push(block);
  }
  if (messages[i] !== 'ZKey Ok!') throw new Error('verify log: no "ZKey Ok!" line');
  blocks.forEach((b, k) => {
    if (b.number !== blocks.length - k) throw new Error('verify log: contributions are not numbered N down to 1');
  });
  const contributions = blocks.reverse().map(({ number, ...rest }) => ({ index: number, ...rest }));
  return { circuitHash: hexOfWords(circuitMatch[1]), contributions };
}

const hexOfWords = (text) => text.replace(/[\s]/g, '');

// ---------------------------------------------------------------------------------------------------------------------
// The check

/**
 * Does `transcript` hold together, and does it match what a verifier measured?
 *
 * observed (every field optional; what is given is compared):
 *   { ptauSha256, r1csSha256, zkeySha256 (the latest or final key file), circuitId (SHA-256 of vkey.json),
 *     verify: { circuitHash, contributions } }   <- only given when `zkey verify` returned true
 * options:
 *   policy            floors applied on top of the transcript's own policy (default PRODUCTION_POLICY)
 *   expectPtauSha256  the phase 1 hash the verifier trusts independently
 *   partial           true while the ceremony is still open (a contributor checking before they add theirs): no beacon, count,
 *                     final section or verification result is required (a verification result that is given is still compared)
 * Returns { ok, errors: [{ rule, message }] }. It reports every problem it finds.
 */
export function checkTranscript(transcript, observed = {}, options = {}) {
  const errors = [];
  const fail = (rule, message) => errors.push({ rule, message });
  if (!isObject(transcript) || transcript.kind !== TRANSCRIPT_KIND || transcript.v !== 1) {
    fail('shape', `not a ${TRANSCRIPT_KIND} transcript`);
    return { ok: false, errors };
  }
  const partial = options.partial === true;
  const policy = effectivePolicy(transcript.policy, options.policy ?? PRODUCTION_POLICY, fail);
  checkHeader(transcript, options, fail);
  const steps = Array.isArray(transcript.steps) ? transcript.steps : [];
  if (steps.length === 0) fail('shape', 'steps is empty');
  else {
    checkChain(steps, fail);
    checkNamesAndHashes(steps, fail);
    checkClosing(steps, policy, partial, fail);
    checkTimes(steps, fail);
  }
  checkObserved(transcript, steps, observed, partial, fail);
  return { ok: errors.length === 0, errors };
}

function effectivePolicy(declared, floor, fail) {
  let minContributors = floor.minContributors;
  let minExp = floor.minBeaconIterationsExp;
  if (!isObject(declared)) fail('policy', 'policy missing');
  else {
    if (Number.isInteger(declared.minContributors) && declared.minContributors >= 1) minContributors = Math.max(minContributors, declared.minContributors);
    else fail('policy', 'policy.minContributors is not a positive integer');
    if (Number.isInteger(declared.minBeaconIterationsExp) && declared.minBeaconIterationsExp >= 10 && declared.minBeaconIterationsExp <= 63)
      minExp = Math.max(minExp, declared.minBeaconIterationsExp);
    else fail('policy', 'policy.minBeaconIterationsExp is not an integer from 10 to 63');
    if (!isText(declared.beaconRule)) fail('policy', 'policy.beaconRule (how the beacon is fixed in advance) is missing');
  }
  return { minContributors, minBeaconIterationsExp: minExp };
}

function checkHeader(t, options, fail) {
  if (!isObject(t.circuit) || !isText(t.circuit.name, 80) || !isObject(t.circuit.r1cs) || !FILE.test(t.circuit.r1cs.file ?? '') || !SHA256.test(t.circuit.r1cs.sha256 ?? ''))
    fail('shape', 'circuit.name, circuit.r1cs.file or circuit.r1cs.sha256 is missing or malformed');
  if (!isObject(t.ptau) || !FILE.test(t.ptau.file ?? '') || !SHA256.test(t.ptau.sha256 ?? '') || !isText(t.ptau.source))
    fail('shape', 'ptau.file, ptau.sha256 or ptau.source is missing or malformed');
  else if (options.expectPtauSha256 !== undefined && t.ptau.sha256 !== options.expectPtauSha256)
    fail('ptau', `phase 1 file ${t.ptau.sha256} is not the expected ${options.expectPtauSha256}`);
}

function checkChain(steps, fail) {
  const first = steps[0];
  if (first?.type !== 'init') fail('chain', 'the first step is not init');
  steps.forEach((s, i) => {
    if (!isObject(s)) return fail('shape', `step ${i} is not an object`);
    if (!SHA256.test(s.sha256 ?? '') || !FILE.test(s.file ?? '')) fail('shape', `step ${i}: file or sha256 missing or malformed`);
    if (i === 0) return;
    if (s.type !== 'contribution' && s.type !== 'beacon') fail('shape', `step ${i}: unknown type ${JSON.stringify(s.type)}`);
    if (s.type === 'beacon' && i !== steps.length - 1) fail('beacon', `step ${i}: the beacon is not the last step`);
    const prev = steps[i - 1];
    if (s.inputSha256 !== prev?.sha256) fail('chain', `step ${i}: input ${s.inputSha256} is not the output of step ${i - 1}`);
    if (s.sha256 === s.inputSha256) fail('chain', `step ${i}: output key equals input key, nothing was contributed`);
  });
}

function checkNamesAndHashes(steps, fail) {
  const names = new Map();
  const hashes = new Map();
  steps.forEach((s, i) => {
    if (!isObject(s) || i === 0) return;
    if (!validContributorName(s.name)) fail('names', `step ${i}: invalid name ${JSON.stringify(s.name)}`);
    else {
      const k = nameKey(s.name);
      if (names.has(k)) fail('names', `steps ${names.get(k)} and ${i} have the same name`);
      names.set(k, i);
    }
    if (!HASH512.test(s.contributionHash ?? '')) fail('hashes', `step ${i}: contributionHash is not 128 hex characters`);
    else {
      if (hashes.has(s.contributionHash)) fail('hashes', `steps ${hashes.get(s.contributionHash)} and ${i} have the same contribution hash`);
      hashes.set(s.contributionHash, i);
    }
  });
}

function checkClosing(steps, policy, partial, fail) {
  const beacons = steps.filter((s) => s?.type === 'beacon');
  const contributions = steps.filter((s) => s?.type === 'contribution').length;
  for (const b of beacons) {
    if (typeof b.beaconHash !== 'string' || !BEACON_HEX.test(b.beaconHash)) fail('beacon', 'beaconHash is not lowercase even-length hex of 1 to 255 bytes');
    if (!Number.isInteger(b.numIterationsExp) || b.numIterationsExp < 10 || b.numIterationsExp > 63) fail('beacon', 'numIterationsExp is not an integer from 10 to 63');
    else if (b.numIterationsExp < policy.minBeaconIterationsExp)
      fail('beacon', `numIterationsExp ${b.numIterationsExp} is below the required ${policy.minBeaconIterationsExp}`);
    if (!isText(b.beaconSource)) fail('beacon', 'beaconSource (where the beacon value came from) is missing');
  }
  if (beacons.length > 1) fail('beacon', 'more than one beacon step');
  if (partial) return;
  if (beacons.length === 0) fail('beacon', 'the ceremony has no beacon step');
  if (contributions < policy.minContributors) fail('count', `${contributions} contributions, ${policy.minContributors} required before the beacon`);
}

function checkTimes(steps, fail) {
  let last = -Infinity;
  steps.forEach((s, i) => {
    if (!isObject(s)) return;
    const ms = typeof s.at === 'string' && ISO.test(s.at) ? Date.parse(s.at) : NaN;
    if (Number.isNaN(ms)) return fail('time', `step ${i}: at is not an ISO UTC time`);
    if (ms < last) fail('time', `step ${i}: dated before the step before it`);
    last = ms;
  });
}

function checkObserved(t, steps, observed, partial, fail) {
  const tip = steps[steps.length - 1];
  if (observed.ptauSha256 !== undefined && observed.ptauSha256 !== t.ptau?.sha256) fail('observed', 'the phase 1 file measured is not the one in the transcript');
  if (observed.r1csSha256 !== undefined && observed.r1csSha256 !== t.circuit?.r1cs?.sha256) fail('observed', 'the r1cs measured is not the one in the transcript');
  if (observed.zkeySha256 !== undefined && observed.zkeySha256 !== tip?.sha256) fail('observed', 'the zkey measured is not the last step of the transcript');
  const v = observed.verify;
  if (v === undefined) {
    if (!partial) fail('observed', 'no cryptographic verification result (zkey verify) was given');
  } else {
    const expected = steps.slice(1);
    if (v.contributions.length !== expected.length) fail('observed', `the key holds ${v.contributions.length} contributions, the transcript lists ${expected.length}`);
    expected.forEach((s, k) => {
      const o = v.contributions[k];
      if (!o) return;
      const same = o.contributionHash === s.contributionHash && o.name === s.name && o.type === s.type;
      if (!same) fail('observed', `contribution ${k + 1}: the key's name, hash or type differs from the transcript (a different chain)`);
      if (s.type === 'beacon' && (o.beaconHash !== s.beaconHash || o.numIterationsExp !== s.numIterationsExp))
        fail('observed', `contribution ${k + 1}: the key's beacon value or exponent differs from the transcript`);
    });
  }
  if (partial) return;
  const f = t.final;
  if (!isObject(f)) return fail('final', 'the transcript has no final section');
  if (f.zkeySha256 !== tip?.sha256) fail('final', 'final.zkeySha256 is not the last step');
  if (!SHA256.test(f.circuitId ?? '') || !HASH512.test(f.circuitHash ?? '')) fail('final', 'final.circuitId or final.circuitHash is malformed');
  if (observed.circuitId === undefined) fail('observed', 'no circuit id (SHA-256 of the exported vkey.json) was given');
  else if (observed.circuitId !== f.circuitId) fail('observed', 'the exported verification key is not the one in the transcript');
  if (v !== undefined && v.circuitHash !== f.circuitHash) fail('observed', 'the circuit hash of the key is not the one in the transcript');
}
