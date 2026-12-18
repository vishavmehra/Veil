// The sample files the open verifier ships (`verifier/examples/`), made on the real flow with a real Groth16 proof, and the
// proof that the verifier accepts what the sites make. Needs the git-ignored wasm and zkey from `npm run build:circuits`;
// not part of `npm run check` (proving takes seconds). To refresh the samples after a circuit rebuild:
//   VEIL_WRITE_EXAMPLES=1 npm run test:circuits -- verifier.examples
// `test/verifier/examples.test.ts` then checks the committed files in the ordinary run. The proof is made with the circuit
// the build ships (BOUND_CIRCUIT), so the sample is the kind of date a site sends today.
import { mkdirSync, writeFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as snarkjs from 'snarkjs';
import { BOUND_CIRCUIT, type BoundCircuit, type DateFile, type Head, type SignedTranscript } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import parallelVkeyText from '../../circuits/build/vkey.json?raw';
import staffedVkeyText from '../../circuits/build/vkey_staffed.json?raw';
import { HANDLERS } from '../../src/resolvers';
import { appendToLog, digestOf } from '../../src/resolvers/log';
import type { StoredProof } from '../../src/resolvers/proof';
import type { Invoke } from '../../static/shared/bridge';
import type { ProveFn } from '../../static/shared/prover';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { loadVkeyFromBundle } from '../../src/store/vkey';
import { verifyGroth16Snarkjs } from '../../src/store/groth16';
import { checkTranscriptFile, makeVerifier } from '../../verifier/check';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SEALED_PROBE, type Site } from '../backend/harness';

const ISSUE = 'ACME-142';
const MILESTONE = 'SUP-3';

const PROVER: Record<BoundCircuit, { wasm: string; zkey: string; vkeyText: string }> = {
  parallel: { wasm: 'circuits/build/schedule_bound.wasm', zkey: 'circuits/build/schedule_bound_final.zkey', vkeyText: parallelVkeyText },
  staffed: {
    wasm: 'circuits/build/schedule_bound_staffed.wasm',
    zkey: 'circuits/build/schedule_bound_staffed_final.zkey',
    vkeyText: staffedVkeyText,
  },
};
const shipped = PROVER[BOUND_CIRCUIT];

const nodeProve: ProveFn = async (input) => {
  const started = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, shipped.wasm, shipped.zkey);
  return {
    proof,
    publicSignals,
    circuitId: sha256Hex(shipped.vkeyText),
    verifiedHere: await snarkjs.groth16.verify(JSON.parse(shipped.vkeyText) as unknown, publicSignals, proof),
    ms: Date.now() - started,
  };
};

const invokeOn =
  (s: Site): Invoke =>
  (name, request) =>
    (HANDLERS[name] as (d: Site['deps'], r: unknown, c: unknown) => Promise<never>)(s.deps, request, {});

function seedJira(s: Site): void {
  // Assigned, so a staffed sample carries real people in its commitment; one chain, so the bound is 5 days either way.
  const issue = (key: string, days: number, blockedBy: string[], resolved = false) =>
    s.platform.jira.issues.set(key, {
      key,
      summary: key,
      resolved,
      remainingSeconds: days * 8 * 3600,
      blockedBy,
      blocks: [],
      assignee: 'ann',
    });
  issue('SUP-3', 2, ['SUP-2']);
  issue('SUP-2', 3, ['SUP-1']);
  issue('SUP-1', 9, [], true);
}

let dateFile: DateFile;
let earlier: Head;
let transcript: SignedTranscript;

/** A support session on the real gate: two questions answered, one refused, then the exchange closed and exported signed. */
async function closedTranscript(): Promise<SignedTranscript> {
  const owner = makeSite('owner'); // holds the file and the chain
  const vendor = makeSite('vendor'); // asks
  const { orgA: orgOwner, orgB: orgVendor } = await pair(owner, vendor);
  const scope = `ticket:${ISSUE}`;
  const fileHash = sha256Hex('sample trace file');
  const first = await ask(vendor, orgOwner, PUBLIC_PROBE, scope);
  await call(owner, 'gate.recordAnswer', { probeId: first, value: 2, tick: 0, fileHash });
  const second = await ask(vendor, orgOwner, 'from requests where status == 503 return exists() as bool', scope);
  await call(owner, 'gate.recordAnswer', { probeId: second, value: true, tick: 0, fileHash });
  await ask(vendor, orgOwner, SEALED_PROBE, scope);
  await call(owner, 'inspector.close', { partner: orgVendor, scope });
  return call(owner, 'inspector.exportSigned', { partner: orgVendor, scope });
}

beforeAll(async () => {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  // Logged before pairing, so the customer pins a head that already covers them: a real "earlier history fingerprint".
  for (const subject of ['ACME-101', 'ACME-102', 'ACME-103', 'ACME-104']) {
    await appendToLog(sup.deps, { type: 'issue.transitioned', subject, actorHash: digestOf(`actor:${subject}`), sourceAt: sup.clock.now, sourceId: `chg-${subject}`, digest: digestOf(`fields:${subject}`) });
  }
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  seedJira(sup);
  for (const s of [sup, cust]) {
    s.deps.loadVkey = loadVkeyFromBundle;
    s.deps.verifyGroth16 = verifyGroth16Snarkjs;
  }
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: MILESTONE });
  const outcome = await sendVerifiedDate(invokeOn(sup), nodeProve, orgCust, MILESTONE);
  expect(outcome.kind).toBe('sent');
  // The file is what the customer's "Download verified-date file" hands out, not one assembled here.
  const [stored] = await cust.store.list<StoredProof>('proof:');
  if (stored === undefined) throw new Error('the customer site holds no proof');
  const out = await call(cust, 'schedule.exportDate', { partner: orgSup, proofId: stored.value.id });
  if (out.earlier === undefined) throw new Error('the customer site kept no earlier head');
  dateFile = out.file;
  earlier = out.earlier;
  transcript = await closedTranscript();
}, 300_000);

describe('what the sites make is what the verifier accepts', () => {
  it('passes every check on the file a customer site holds, against the head it held before', async () => {
    const verifier = makeVerifier(snarkjs);
    const { verdict } = await verifier.checkDateFile(JSON.stringify(dateFile), JSON.stringify(earlier));
    expect(verdict.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(verdict.ok).toBe(true);
    expect(verdict.checks.find((c) => c.id === 'history')?.status).toBe('pass');
    expect(verdict.facts?.boundDays).toBe(5);
    expect(verdict.facts?.circuitId).toBe(sha256Hex(shipped.vkeyText));
  });

  it('passes every check on the signed transcript a data owner site exports once the exchange is closed', () => {
    const report = checkTranscriptFile(JSON.stringify(transcript));
    if (report.kind !== 'signed') throw new Error('not read as a signed transcript');
    // The only check left out is the public timestamp: these sites have no time-stamp service here, so nothing was anchored and
    // the shipped sample carries no receipt (a sample must not hold a made-up one). test/verifier/anchor.test.ts covers the anchored file.
    expect(report.verdict.checks.filter((c) => c.status !== 'pass')).toEqual([{ id: 'closed-anchor', status: 'skipped' }]);
    expect(report.verdict.facts).toMatchObject({ entries: 5, released: 4, refused: 1, closed: true });
  });

  it('writes the sample files when asked', () => {
    if (process.env['VEIL_WRITE_EXAMPLES'] !== '1') return;
    mkdirSync('verifier/examples', { recursive: true });
    const write = (name: string, value: unknown): void => {
      writeFileSync(`verifier/examples/${name}`, JSON.stringify(value, null, 2) + '\n');
    };
    write('verified-date.json', dateFile);
    write('earlier-history-fingerprint.json', earlier);
    write('transcript.json', transcript);
  });
});
