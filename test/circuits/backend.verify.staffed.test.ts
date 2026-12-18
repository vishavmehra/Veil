// P1 item 3: a real Groth16 proof of a STAFFED bound through the real backend path, the way backend.verify.test.ts does it
// for the parallel circuit. The switch is on for this file (mocked, so it holds whatever BOUND_CIRCUIT ships): the backend
// commits the person on each task, the supplier's flow (`sendVerifiedDate`) plans with people counted and proves with the
// staffed circuit, and both sites verify with the pinned staffed key from the bundle. The prover is snarkjs in Node over
// the git-ignored circuits/build/schedule_bound_staffed.{wasm,zkey} from `npm run build:circuits -- staffed`.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as snarkjs from 'snarkjs';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  BOUND_CIRCUIT: 'staffed',
}));

const { BOUND_CIRCUIT, boundPlan, boundWitness, COST_BOUND_BITS } = await import('@veil/core');
type BoundProof = import('@veil/core').BoundProof;
const { sha256Hex } = await import('@veil/crypto');
const { default: vkey } = await import('../../circuits/build/vkey_staffed.json');
const { default: vkeyText } = await import('../../circuits/build/vkey_staffed.json?raw');
const { default: parallelVkey } = await import('../../circuits/build/vkey.json');
const { HANDLERS } = await import('../../src/resolvers');
const { loadAccount } = await import('../../src/state/ledger');
const { K } = await import('../../src/state/keys');
const { verifyGroth16Snarkjs } = await import('../../src/store/groth16');
const { loadVkeyFromBundle, PINNED_CIRCUIT_ID, PINNED_STAFFED_CIRCUIT_ID } = await import('../../src/store/vkey');
const { loadCrossings, receivedBounds } = await import('../../static/shared/received-bounds');
const { COPY } = await import('../../static/shared/copy');
const { makeVerifier } = await import('../../verifier/check');
const { sendVerifiedDate } = await import('../../static/shared/schedule-flow');
const { call, makeSite, pair } = await import('../backend/harness');
type Site = ReturnType<typeof makeSite>;
type Invoke = import('../../static/shared/bridge').Invoke;
type ProveFn = import('../../static/shared/prover').ProveFn;

const ISSUE = 'CUST-7';
const MILESTONE = 'SUP-3';
const WASM = 'circuits/build/schedule_bound_staffed.wasm';
const ZKEY = 'circuits/build/schedule_bound_staffed_final.zkey';

let provingMs = 0;
const nodeProve: ProveFn = async (input) => {
  const started = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM, ZKEY);
  provingMs = Date.now() - started;
  console.info(`staffed 64/128 proof in Node: ${provingMs} ms`); // the figure the proving-time note records
  return {
    proof,
    publicSignals,
    circuitId: sha256Hex(vkeyText), // the browser hashes the fetched file the same way
    verifiedHere: await snarkjs.groth16.verify(vkey, publicSignals, proof),
    ms: provingMs,
  };
};

const invokeOn =
  (s: Site): Invoke =>
  (name, request) =>
    (HANDLERS[name] as (d: Site['deps'], r: unknown, c: unknown) => Promise<never>)(s.deps, request, {});

/** Ann does SUP-1 and SUP-2 (3 days each), both block SUP-3 (1 day): 4 days if people did not count (rung 5), 7 staffed. */
function seedJira(s: Site): void {
  const issue = (key: string, days: number, blockedBy: string[], assignee?: string) =>
    s.platform.jira.issues.set(key, {
      key,
      summary: key,
      resolved: false,
      remainingSeconds: days * 8 * 3600,
      blockedBy,
      blocks: [],
      ...(assignee === undefined ? {} : { assignee }),
    });
  issue('SUP-3', 1, ['SUP-1', 'SUP-2']);
  issue('SUP-2', 3, [], 'ann');
  issue('SUP-1', 3, [], 'ann');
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

beforeAll(async () => {
  expect(BOUND_CIRCUIT).toBe('staffed');
  sup = makeSite('sup');
  cust = makeSite('cust');
  ({ orgA: orgSup, orgB: orgCust } = await pair(sup, cust));
  seedJira(sup);
  for (const s of [sup, cust]) {
    s.deps.loadVkey = loadVkeyFromBundle; // the pinned keys, from the bundle, chosen by the id a proof names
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

describe('a real staffed proof, end to end', () => {
  it('goes from the supplier browser flow to a verified, noted bound on the customer site', async () => {
    expect(outcome).toEqual({ kind: 'sent', boundDays: 7 }); // one person, two 3-day tasks in turn, then 1 day
    const p = proofSent();
    expect(p.circuitId).toBe(PINNED_STAFFED_CIRCUIT_ID);
    expect(p.publicSignals[0]).toBe(p.commitment);
    expect(p.publicSignals[3]).toBe('7');

    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    const stored = await cust.store.list<{ boundDays: number; issueKey: string }>('proof:');
    expect(stored.map((r) => ({ days: r.value.boundDays, issue: r.value.issueKey }))).toEqual([{ days: 7, issue: ISSUE }]);
    expect(cust.platform.jira.comments[0]?.text).toContain('within 7 working days');
    expect(cust.logs.some((l) => l.includes('proof.rejected'))).toBe(false);
    const listed = receivedBounds(await loadCrossings(invokeOn(cust), orgSup));
    expect(listed.map((b) => ({ days: b.days, issueKey: b.issueKey, circuit: b.circuit }))).toEqual([{ days: 7, issueKey: ISSUE, circuit: 'staffed' }]);
    expect(provingMs).toBeGreaterThan(0);
  });

  it('notes the staffed statement on the ticket: people counted, and what that does not show', () => {
    const text = cust.platform.jira.comments[0]?.text ?? '';
    expect(text).toContain(COPY['tx.bound.staffed']);
    expect(text).toContain(COPY['tx.bound.staffed.not']);
    expect(text).not.toContain(COPY['tx.bound.parallel']);
  });

  it('exports a verified-date file the open verifier checks offline against the staffed key', async () => {
    const [stored] = await cust.store.list<{ id: string }>('proof:');
    if (stored === undefined) throw new Error('the customer site holds no proof');
    const out = await call(cust, 'schedule.exportDate', { partner: orgSup, proofId: stored.value.id });
    const { verdict } = await makeVerifier(snarkjs).checkDateFile(JSON.stringify(out.file), out.earlier === undefined ? undefined : JSON.stringify(out.earlier));
    expect(verdict.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(verdict.ok).toBe(true);
    expect(verdict.facts).toMatchObject({ boundDays: 7, circuitId: PINNED_STAFFED_CIRCUIT_ID });
  });
});

describe('the production verifier on that proof', () => {
  it('accepts it under the staffed key only, and rejects a changed public signal in any position', async () => {
    const { proof, publicSignals } = proofSent();
    expect(await verifyGroth16Snarkjs(vkey, publicSignals, proof)).toBe(true);
    expect(await verifyGroth16Snarkjs(parallelVkey, publicSignals, proof)).toBe(false);
    for (let i = 0; i < publicSignals.length; i++) {
      const changed = publicSignals.map((s, j) => (j === i ? String(BigInt(s) + 1n) : s));
      expect(await verifyGroth16Snarkjs(vkey, changed, proof), `signal ${i}`).toBe(false);
    }
  });
});

describe('through the backend', () => {
  it('refuses the staffed proof relabelled as the parallel circuit (checked against that key)', async () => {
    const relabelled: BoundProof = { ...proofSent(), circuitId: PINNED_CIRCUIT_ID };
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: relabelled })).rejects.toThrow(/proof-does-not-verify/);
  });

  it('refuses the parallel rung (5) on the staffed proof', async () => {
    const p = proofSent();
    const five: BoundProof = { ...p, boundDays: 5, publicSignals: [...p.publicSignals.slice(0, 3), '5'] };
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof: five })).rejects.toThrow(/proof-does-not-verify/);
  });
});

describe('no proof exists for an understated staffed plan (64 tasks / 128 edges)', () => {
  it('the prover cannot build a witness for the parallel finish times at the parallel rung', async () => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: MILESTONE });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const snapshot = { id: snap.snapshotId, milestoneIdx: snap.milestoneIdx, tasks: snap.tasks, edges: snap.edges, commitment: stored?.commitment ?? '', logSeq: 0 };
    const staffed = boundPlan('staffed', snap.tasks, snap.edges, snap.milestoneIdx);
    const parallel = boundPlan('parallel', snap.tasks, snap.edges, snap.milestoneIdx);
    if ('error' in staffed || 'error' in parallel) throw new Error('plan failed');
    expect(parallel.finish[snap.milestoneIdx]).toBe(4);
    // The honest witness for this snapshot was proved above (same plan, another salt). The understated one has none.
    const understated = boundWitness('staffed', snapshot, { finish: parallel.finish, perm: staffed.perm ?? [] }, BigInt(snap.salt), BigInt(snap.milestoneRef), 5);
    await expect(snarkjs.groth16.fullProve(understated, WASM, ZKEY)).rejects.toThrow(/Assert Failed/);
  });
});
