import { describe, expect, it } from 'vitest';
import { COST_BOUND_BITS, HEAD_MAX_AGE_MS, MAX_EDGES, MAX_TASKS, type BoundProof } from '@veil/core';
import { hashNode } from '@veil/crypto';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { headSigOk, leafAt, leafHashOf } from '../../src/resolvers/log';
import { verifyInclusion } from '@veil/core';
import { call, makeSite, orgOf, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';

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

async function setup(): Promise<{
  sup: Site;
  cust: Site;
  orgSup: string;
  orgCust: string;
  snapshotId: string;
  commitment: string;
  milestoneRef: string;
  milestoneIdx: number;
}> {
  const sup = makeSite('sup'); // owns the schedule
  const cust = makeSite('cust'); // asks for a bound
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  seedJira(sup);
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
  const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
  return {
    sup,
    cust,
    orgSup,
    orgCust,
    snapshotId: snap.snapshotId,
    commitment: stored?.commitment ?? '',
    milestoneRef: snap.milestoneRef,
    milestoneIdx: snap.milestoneIdx,
  };
}

/** What the browser hands back after proving: only the proof, its public signals and a pointer to the leaf. */
const browserProof = (commitment: string, ref: string, idx: number, days: number, seq = 0): BoundProof => ({
  id: 'browser-id',
  circuitId: CIRCUIT_ID,
  head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
  snapshotLeaf: { seq, size: 1, path: [] },
  commitment,
  boundDays: days,
  proof: { pi_a: ['1', '2', '1'] },
  publicSignals: [commitment, ref, String(idx), String(days)],
});

describe('schedule snapshot and commit (D-31)', () => {
  it('builds a padded graph from unresolved issues, with the blocker before the blocked', async () => {
    const { sup } = await setup();
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(snap.tasks).toHaveLength(MAX_TASKS);
    expect(snap.edges).toHaveLength(MAX_EDGES);
    expect(snap.tasks.filter((t) => t.active === 1).map((t) => t.durationDays)).toEqual([2, 3]);
    expect(snap.edges.filter((e) => e.active === 1)).toEqual([{ from: 1, to: snap.milestoneIdx, active: 1 }]);
    expect(snap.milestoneIdx).toBe(0);
  });

  it('commit appends one snapshot leaf; the signed head and the inclusion path verify; a repeat adds nothing', async () => {
    const { sup, snapshotId, commitment } = await setup();
    const first = await call(sup, 'schedule.commit', { snapshotId });
    const again = await call(sup, 'schedule.commit', { snapshotId });
    expect(again).toEqual(first);
    expect(first.head.size).toBe(1);
    expect(
      headSigOk(
        (await sup.deps.secrets.get('keys:sign')) === undefined ? '' : await signKeyOf(sup),
        first.head,
      ),
    ).toBe(true);
    const leaf = await leafAt(sup.deps, first.inclusion.seq);
    expect(leaf).toMatchObject({ type: 'snapshot.schedule', subject: snapshotId, digest: commitment });
    expect(
      verifyInclusion(
        leafHashOf(leaf as NonNullable<typeof leaf>),
        first.inclusion,
        BigInt(first.head.root),
        hashNode,
      ),
    ).toBe(true);
    expect(await call(sup, 'log.head', {})).toEqual(first.head);
  });

  it('refresh needs a committed snapshot', async () => {
    const { sup, snapshotId } = await setup();
    expect(await call(sup, 'schedule.refresh', { snapshotId, unchanged: true })).toEqual({ ok: false });
    await call(sup, 'schedule.commit', { snapshotId });
    expect(await call(sup, 'schedule.refresh', { snapshotId, unchanged: true })).toEqual({ ok: true });
  });
});

async function signKeyOf(s: Site): Promise<string> {
  return (await import('../../src/state/identity')).siteIdentity(s.deps).then((i) => i.signKeyHex);
}

describe('schedule.submit sends a verified proof and charges the bound (D-34, D-35)', () => {
  it("happy path: charged on the supplier, verified and noted on the customer's issue", async () => {
    const { sup, cust, orgSup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    expect(
      await call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
      }),
    ).toEqual({ ok: true });

    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    expect((await loadAccount(sup.deps, orgCust, 'relationship')).spentBits).toBe(COST_BOUND_BITS);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.platform.jira.comments[0]).toMatchObject({ key: ISSUE });
    expect(cust.platform.jira.comments[0]?.text).toContain('within 7 working days');
    const timeline = await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null });
    expect(timeline.items.map((c) => c.kind)).toContain('proof');
    // The customer's screen reads the verified bound from this row; the supplier's own row carries no such fact.
    expect(timeline.items.find((c) => c.kind === 'proof')?.verifiedBound).toEqual({
      days: 7,
      issueKey: ISSUE,
      milestoneRef,
    });
    const sent = await call(sup, 'inspector.timeline', { partner: orgCust, cursor: null });
    expect(sent.items.find((c) => c.kind === 'proof')?.verifiedBound).toBeUndefined();
    expect((await cust.store.list<{ issueKey: string }>('proof:')).map((r) => r.value.issueKey)).toEqual([ISSUE]);
  });

  it('a proof that does not verify is not sent and not charged', async () => {
    const { sup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    sup.verdict.ok = false;
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
      }),
    ).rejects.toThrow(/does not verify/);
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(0);
  });

  it('cheap checks run before the Groth16 check: a bound off the ladder never reaches the verifier', async () => {
    const { sup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    let verifierCalls = 0;
    sup.deps.verifyGroth16 = async () => (verifierCalls++, true);
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 8),
      }),
    ).rejects.toThrow(/ladder/);
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 7, 5),
      }),
    ).rejects.toThrow(/committed snapshot/);
    expect(verifierCalls).toBe(0);
  });

  it('refuses when the verification key has not been built, with a clear reason', async () => {
    const { sup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    sup.vkey.value = undefined;
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
      }),
    ).rejects.toThrow(/no-verification-key/);
  });

  it('refuses a circuit id the site does not accept', async () => {
    const { sup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    const proof = { ...browserProof(commitment, milestoneRef, milestoneIdx, 7), circuitId: 'd'.repeat(64) };
    await expect(call(sup, 'schedule.submit', { partner: orgCust, proof })).rejects.toThrow(
      /unknown-circuit/,
    );
  });

  it('refuses when the partner never asked for a bound on that milestone', async () => {
    const { sup, orgCust, snapshotId, commitment, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, '12345', milestoneIdx, 7),
      }),
    ).rejects.toThrow(/did not ask/);
  });

  it('a bound that does not fit the ticket budget is not sent', async () => {
    const { sup, cust, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    await call(sup, 'gate.setPolicy', {
      scope: `ticket:${ISSUE}`,
      schemaId: 'har/1',
      budgetBits: COST_BOUND_BITS - 1,
    });
    await expect(
      call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
      }),
    ).rejects.toThrow(/budget/);
    expect(cust.platform.jira.comments).toHaveLength(0);
  });

  it('the customer rejects a proof its own check does not verify: nothing is stored or noted', async () => {
    const { sup, cust, orgSup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    cust.verdict.ok = false;
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
    });
    expect(cust.platform.jira.comments).toHaveLength(0);
    expect(await cust.store.list(`proof:`)).toHaveLength(0);
    expect(cust.logs.some((l) => l.includes('proof.rejected'))).toBe(true);
    void orgSup;
  });

  it('the customer ignores a proof for a milestone it never asked about', async () => {
    const { sup, cust, orgSup, orgCust, snapshotId, commitment, milestoneRef, milestoneIdx } = await setup();
    await call(sup, 'schedule.commit', { snapshotId });
    await cust.store.delete(K.boundReqOut(orgSup, milestoneRef));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(commitment, milestoneRef, milestoneIdx, 7),
    });
    expect(cust.platform.jira.comments).toHaveLength(0);
    expect(await orgOf(cust)).toBe(orgCust);
  });
});

describe('schedule.snapshot reads Jira as the invoking user (SEC-05)', () => {
  it('reads every issue with the permissions of the person who asked, when there is one', async () => {
    const { sup } = await setup();
    sup.platform.jira.reads.length = 0;
    await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' }, { accountId: 'acct-1' });
    expect(sup.platform.jira.reads.length).toBeGreaterThan(0);
    expect(sup.platform.jira.reads.every((r) => r.as === 'user')).toBe(true);
  });

  it('reads as the app only when no user is present', async () => {
    const { sup } = await setup();
    sup.platform.jira.reads.length = 0;
    await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' }, {});
    expect(sup.platform.jira.reads.length).toBeGreaterThan(0);
    expect(sup.platform.jira.reads.every((r) => r.as === 'app')).toBe(true);
  });

  it('stops when the user cannot see an issue in the plan, instead of proving a looser bound without it', async () => {
    const { sup } = await setup();
    sup.platform.jira.hiddenFromUser.add('SUP-2');
    await expect(
      call(sup, 'schedule.snapshot', { milestone: 'SUP-3' }, { accountId: 'acct-1' }),
    ).rejects.toThrow(/SUP-2/);
  });
});

describe('a bound proof is fresh, and answers one request once (SEC-06)', () => {
  /** Everything up to a committed snapshot, and the one call that sends the proof of it. */
  async function ready() {
    const s = await setup();
    await call(s.sup, 'schedule.commit', { snapshotId: s.snapshotId });
    const submit = (commitment = s.commitment) =>
      call(s.sup, 'schedule.submit', {
        partner: s.orgCust,
        proof: browserProof(commitment, s.milestoneRef, s.milestoneIdx, 7),
      });
    const askAgain = () =>
      call(s.cust, 'schedule.request', { partner: s.orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
    return { ...s, submit, askAgain };
  }

  it("the comment on the customer's issue says which day the plan is from", async () => {
    const { cust, submit } = await ready();
    await submit();
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.platform.jira.comments[0]?.text).toContain('as of 2026-12-17');
  });

  it('a snapshot older than the latest request is not sent, and not charged', async () => {
    const { sup, cust, orgCust, submit, askAgain } = await ready();
    cust.clock.now += 60_000;
    sup.clock.now += 60_000;
    await askAgain(); // the customer asks again; the old snapshot cannot answer a question asked after it was taken
    await expect(submit()).rejects.toThrow(/snapshot-older-than-request/);
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(0);
    expect(cust.platform.jira.comments).toHaveLength(0);
  });

  it('the customer refuses a snapshot older than its own request even if the sender did not', async () => {
    const { cust, submit, askAgain } = await ready();
    cust.clock.now += 60_000; // only the customer's clock moves: the supplier's own check passes
    await askAgain();
    await submit();
    expect(cust.platform.jira.comments).toHaveLength(0);
    expect(await cust.store.list('proof:')).toHaveLength(0);
    expect(cust.logs.some((l) => l.includes('snapshot-older-than-request'))).toBe(true);
  });

  it('a snapshot older than HEAD_MAX_AGE_MS is refused at verification, by the sender and by the receiver', async () => {
    const own = await ready();
    own.sup.clock.now += HEAD_MAX_AGE_MS + 1;
    own.cust.clock.now += HEAD_MAX_AGE_MS + 1;
    await expect(own.submit()).rejects.toThrow(/snapshot-too-old/);

    const theirs = await ready();
    theirs.cust.clock.now += HEAD_MAX_AGE_MS + 1; // the sender's clock says it is fresh; the receiver's does not
    await theirs.submit();
    expect(theirs.cust.platform.jira.comments).toHaveLength(0);
    expect(theirs.cust.logs.some((l) => l.includes('snapshot-too-old'))).toBe(true);
  });

  it('a second proof for a request that was already answered is dropped: one comment, one stored proof', async () => {
    const { cust, submit } = await ready();
    await submit();
    await submit(); // a replay (or a second send) of an answer to the same request
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(await cust.store.list('proof:')).toHaveLength(1);
    expect(cust.logs.some((l) => l.includes('already-answered'))).toBe(true);
  });

  it('asking again opens the door again: a newer snapshot answers the new request', async () => {
    const { sup, cust, submit, askAgain, milestoneRef, milestoneIdx, orgCust } = await ready();
    await submit();
    cust.clock.now += 1_000;
    sup.clock.now += 1_000;
    await askAgain();
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', milestoneRef, milestoneIdx, 7, 1),
    });
    expect(cust.platform.jira.comments).toHaveLength(2);
  });
});
