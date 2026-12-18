// A real Groth16 proof through the real backend path (roadmap item 8, AT-12, AT-13): the supplier's flow from the UI
// (`sendVerifiedDate`: snapshot -> plan -> ladder -> witness -> prove -> commit -> submit) against two paired fake sites
// whose `verifyGroth16` is the production snarkjs call and whose key is the pinned one. The prover here is snarkjs in
// Node over circuits/build (the browser runs the same files in a worker). Needs the git-ignored wasm and zkey from
// `npm run build:circuits`. Not part of `npm run check`: proving at 64 tasks / 128 edges takes seconds. The parallel
// circuit is switched on for this file (mocked), whatever BOUND_CIRCUIT ships; backend.verify.staffed.test.ts is the other.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as snarkjs from 'snarkjs';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  BOUND_CIRCUIT: 'parallel',
}));
import { COST_BOUND_BITS } from '@veil/core';
import type { BoundProof } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import vkey from '../../circuits/build/vkey.json';
import vkeyText from '../../circuits/build/vkey.json?raw';
import { HANDLERS } from '../../src/resolvers';
import { loadAccount } from '../../src/state/ledger';
import { verifyGroth16Snarkjs } from '../../src/store/groth16';
import { loadVkeyFromBundle, PINNED_CIRCUIT_ID, pinnedVkey } from '../../src/store/vkey';
import type { Invoke } from '../../static/shared/bridge';
import type { ProveFn } from '../../static/shared/prover';
import { loadCrossings, receivedBounds } from '../../static/shared/received-bounds';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { call, makeSite, pair, type Site } from '../backend/harness';

const ISSUE = 'CUST-7';
const MILESTONE = 'SUP-3';

/** Another key for the same circuit shape: two points of the real key swapped, so no real proof verifies against it. */
const [ic0, ic1, ...icRest] = vkey.IC;
const wrongKey = { ...vkey, IC: [ic1, ic0, ...icRest] };

const nodeProve: ProveFn = async (input) => {
  const started = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    input,
    'circuits/build/schedule_bound.wasm',
    'circuits/build/schedule_bound_final.zkey',
  );
  return {
    proof,
    publicSignals,
    circuitId: sha256Hex(vkeyText), // the browser hashes the fetched file the same way
    verifiedHere: await snarkjs.groth16.verify(vkey, publicSignals, proof),
    ms: Date.now() - started,
  };
};

const invokeOn =
  (s: Site): Invoke =>
  (name, request) =>
    (HANDLERS[name] as (d: Site['deps'], r: unknown, c: unknown) => Promise<never>)(s.deps, request, {});

function seedJira(s: Site): void {
  const issue = (key: string, days: number, blockedBy: string[], resolved = false) =>
    s.platform.jira.issues.set(key, {
      key,
      summary: key,
      resolved,
      remainingSeconds: days * 8 * 3600,
      blockedBy,
      blocks: [],
    });
  issue('SUP-3', 2, ['SUP-2']);
  issue('SUP-2', 3, ['SUP-1']);
  issue('SUP-1', 9, [], true); // finished work is not a task
}

let sup: Site;
let cust: Site;
let orgSup: string;
let orgCust: string;
let submitted: BoundProof | undefined;
let outcome: Awaited<ReturnType<typeof sendVerifiedDate>>;

const proofSent = (): BoundProof => {
  if (submitted === undefined) throw new Error('the flow never reached schedule.submit');
  return submitted;
};
const storedProofs = async (): Promise<number> => (await cust.store.list('proof:')).length;

beforeAll(async () => {
  sup = makeSite('sup'); // owns the schedule, proves
  cust = makeSite('cust'); // asked for the date, verifies
  ({ orgA: orgSup, orgB: orgCust } = await pair(sup, cust));
  seedJira(sup);
  for (const s of [sup, cust]) {
    s.deps.loadVkey = loadVkeyFromBundle; // the pinned key, from the bundle
    s.deps.verifyGroth16 = verifyGroth16Snarkjs; // the production verifier
  }
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: MILESTONE });
  const toSupplier = invokeOn(sup);
  const recording: Invoke = (name, request) => {
    if (name === 'schedule.submit') submitted = (request as { proof: BoundProof }).proof;
    return toSupplier(name, request);
  };
  outcome = await sendVerifiedDate(recording, nodeProve, orgCust, MILESTONE);
}, 300_000);

afterEach(() => {
  sup.deps.loadVkey = loadVkeyFromBundle;
  sup.deps.verifyGroth16 = verifyGroth16Snarkjs;
});

describe('a real proof, end to end', () => {
  it('goes from the supplier browser flow to a verified, noted bound on the customer site', async () => {
    expect(outcome).toEqual({ kind: 'sent', boundDays: 5 }); // 2 + 3 working days on the longest path, smallest rung >= 5
    const p = proofSent();
    expect(p.circuitId).toBe(PINNED_CIRCUIT_ID);
    expect(p.publicSignals).toHaveLength(4); // commitment, milestoneRef, milestoneIdx, boundDays (D-34 order)
    expect(p.publicSignals[0]).toBe(p.commitment);
    expect(p.publicSignals[3]).toBe('5');

    // The supplier charged its own ledger, once (D-35); the customer stored, noted and listed the bound.
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    const stored = await cust.store.list<{ boundDays: number; issueKey: string }>('proof:');
    expect(stored.map((r) => ({ days: r.value.boundDays, issue: r.value.issueKey }))).toEqual([{ days: 5, issue: ISSUE }]);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.platform.jira.comments[0]).toMatchObject({ key: ISSUE });
    expect(cust.platform.jira.comments[0]?.text).toContain('within 5 working days');
    expect(cust.logs.some((l) => l.includes('proof.rejected'))).toBe(false);

    const listed = receivedBounds(await loadCrossings(invokeOn(cust), orgSup));
    expect(listed.map((b) => ({ days: b.days, issueKey: b.issueKey }))).toEqual([{ days: 5, issueKey: ISSUE }]);
  });
});

describe('the production verifier on that proof', () => {
  it('accepts it, and rejects a changed public signal in any position', async () => {
    const { proof, publicSignals } = proofSent();
    expect(await verifyGroth16Snarkjs(vkey, publicSignals, proof)).toBe(true);
    for (let i = 0; i < publicSignals.length; i++) {
      const changed = publicSignals.map((s, j) => (j === i ? String(BigInt(s) + 1n) : s));
      expect(await verifyGroth16Snarkjs(vkey, changed, proof), `signal ${i}`).toBe(false);
    }
  });

  it('rejects it under another verification key, and a proof object that is not one', async () => {
    const { proof, publicSignals } = proofSent();
    expect(await verifyGroth16Snarkjs(wrongKey, publicSignals, proof)).toBe(false);
    expect(await verifyGroth16Snarkjs(vkey, publicSignals, { ...(proof as object), pi_a: ['1', '2', '1'] }).catch(() => false)).toBe(false);
  });
});

describe('through the backend: the supplier checks its own proof before it charges or sends', () => {
  const spent = async (): Promise<number> => (await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits;

  it('refuses a public signal that was changed to another rung of the ladder (the pairing check catches it)', async () => {
    const p = proofSent();
    const tampered: BoundProof = { ...p, boundDays: 7, publicSignals: [p.publicSignals[0] as string, p.publicSignals[1] as string, p.publicSignals[2] as string, '7'] };
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: tampered })).rejects.toThrow(/proof-does-not-verify/);
    expect(await spent()).toBe(COST_BOUND_BITS); // nothing more was charged
  });

  it('refuses a commitment that is not the committed snapshot before it runs the pairing check', async () => {
    const p = proofSent();
    const other = [String(BigInt(p.publicSignals[0] as string) + 1n), ...p.publicSignals.slice(1)];
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: { ...p, publicSignals: other } })).rejects.toThrow(/committed snapshot/);
  });

  it('refuses under the wrong key, and under a key that is not the pinned one', async () => {
    sup.deps.loadVkey = async () => ({ vkey: wrongKey, circuitIds: [PINNED_CIRCUIT_ID] });
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: proofSent() })).rejects.toThrow(/proof-does-not-verify/);
    sup.deps.loadVkey = async () => pinnedVkey(wrongKey); // not the pinned key: no key at all
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: proofSent() })).rejects.toThrow(/no-verification-key/);
    expect(await spent()).toBe(COST_BOUND_BITS);
  });

  it('refuses a proof that names another circuit', async () => {
    const other: BoundProof = { ...proofSent(), circuitId: 'd'.repeat(64) };
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: other })).rejects.toThrow(/unknown-circuit/);
  });
});

describe('through the backend: the customer does not trust the supplier to have checked', () => {
  it('refuses a tampered proof that a careless supplier sent anyway: nothing stored, noted or listed', async () => {
    const p = proofSent();
    // A fresh request: the first one already has its answer, and a second answer to it is refused before any check (SEC-06).
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: MILESTONE });
    sup.deps.verifyGroth16 = async () => true; // a supplier that skips its own check
    const tampered: BoundProof = { ...p, boundDays: 7, publicSignals: [p.publicSignals[0] as string, p.publicSignals[1] as string, p.publicSignals[2] as string, '7'] };
    await call(sup, 'schedule.submit', { partner: orgCust, proof: tampered });

    expect(cust.logs.some((l) => l.includes('proof.rejected') && l.includes('proof-does-not-verify'))).toBe(true);
    expect(await storedProofs()).toBe(1);
    expect(cust.platform.jira.comments).toHaveLength(1);
    const listed = receivedBounds(await loadCrossings(invokeOn(cust), orgSup));
    expect(listed.map((b) => b.days)).toEqual([5]); // the real bound is still the only one
  });

  it('refuses under its own wrong key even when the supplier signed and sent a genuine proof', async () => {
    const rejected = (): number => cust.logs.filter((l) => l.includes('proof.rejected')).length;
    const before = rejected();
    cust.deps.loadVkey = async () => ({ vkey: wrongKey, circuitIds: [PINNED_CIRCUIT_ID] });
    try {
      await call(sup, 'schedule.submit', { partner: orgCust, proof: proofSent() });
    } finally {
      cust.deps.loadVkey = loadVkeyFromBundle;
    }
    // The supplier's own check (right key) passed and it sent; the customer's (wrong key) refused.
    expect(rejected()).toBe(before + 1);
    expect(await storedProofs()).toBe(1);
  });
});
