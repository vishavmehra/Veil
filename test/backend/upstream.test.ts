// Two hops (roadmap §2.2 #7, design-doc §12.4, D-20): the customer C asks the supplier S for a date; S waits on a
// sub-supplier T for one task. T proves its own bound to S (the ordinary flow, S as the customer), S uses that bound as the
// duration of the task, and forwards T's proof inside its own so that C, who is not paired with T, can check it too.
// Three real sites on the in-memory fakes; the Groth16 check is the harness's fake (the circuit is not under test here).
import { describe, expect, it } from 'vitest';
import {
  COST_BOUND_BITS,
  HEARTBEAT_MS,
  MAX_ENVELOPE_BYTES,
  LADDER_DAYS,
  pickBound,
  planSchedule,
  type BoundProof,
} from '@veil/core';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { siteIdentity } from '../../src/state/identity';
import { getPartner } from '../../src/state/partners';
import { handleProof, type StoredProof, type WireBoundProof } from '../../src/resolvers/proof';
import { loadSnap } from '../../src/resolvers/schedule';
import { checkSentBounds } from '../../src/triggers/bound-check';
import { readSealedBody } from '../../src/transport/body';
import { call, connect, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const CUST_ISSUE = 'CUST-7'; // C's own ticket the date is for
const SUP_ISSUE = 'SUP-2'; // S's own issue that stands for T's work; it is also a task in S's plan
const HOUR = 3_600_000;

const issue = (s: Site, key: string, days: number | null, blockedBy: string[], resolved = false): void => {
  s.platform.jira.issues.set(key, {
    key,
    summary: key,
    resolved,
    remainingSeconds: days === null ? null : days * 8 * 3600,
    blockedBy,
    blocks: [],
  });
};

const browserProof = (commitment: string, ref: string, idx: number, days: number, seq: number): BoundProof => ({
  id: 'browser-id',
  circuitId: CIRCUIT_ID,
  head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
  snapshotLeaf: { seq, size: 1, path: [] },
  commitment,
  boundDays: days,
  proof: { pi_a: ['1', '2', '1'] },
  publicSignals: [commitment, ref, String(idx), String(days)],
});

/** The bound an honest browser would prove for a snapshot: the smallest ladder step that holds. */
function boundOf(snap: { tasks: Parameters<typeof planSchedule>[0]; edges: Parameters<typeof planSchedule>[1]; milestoneIdx: number }): number {
  const plan = planSchedule(snap.tasks, snap.edges, snap.milestoneIdx);
  if ('error' in plan) throw new Error(plan.error);
  const step = pickBound(plan.finish[snap.milestoneIdx] ?? 0, LADDER_DAYS);
  if (step === 'beyond') throw new Error('beyond the ladder');
  return step;
}

async function setup() {
  const t = makeSite('sub');
  const s = makeSite('sup');
  const c = makeSite('cust');
  const { orgA: orgT, orgB: orgS } = await pair(t, s);
  const { orgB: orgC } = await pair(s, c);
  connect(t, s, c); // pairing wired each pair on its own; now every site can reach the others it knows
  for (const x of [t, s, c]) x.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  // T: TSUB-9 (3 days) waits for TSUB-8 (4 days): finishes in 7, so it proves "within 7".
  issue(t, 'TSUB-9', 3, ['TSUB-8']);
  issue(t, 'TSUB-8', 4, []);
  // S: SUP-3 (2 days) waits for SUP-2, the task that stands for T's work. Its own estimate is empty: without T's date it
  // would take the default 3 days and the plan would fit within 5; with T's 7 it fits within 10.
  issue(s, 'SUP-3', 2, [SUP_ISSUE]);
  issue(s, SUP_ISSUE, null, []);

  const all = [t, s, c];
  const later = (ms: number): void => void all.forEach((x) => (x.clock.now += ms));

  /** S asks T for a date on `milestone`, linked to S's own issue SUP-2; T snapshots, commits and sends (S's side verifies it). */
  async function tSends(milestone = 'TSUB-9'): Promise<number> {
    await call(s, 'schedule.request', { partner: orgT, issueKey: SUP_ISSUE, milestoneRef: milestone });
    const snap = await call(t, 'schedule.snapshot', { milestone });
    const { inclusion } = await call(t, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await t.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const days = boundOf(snap);
    await call(t, 'schedule.submit', {
      partner: orgS,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
    return days;
  }

  const askC = (): Promise<{ ok: boolean }> =>
    call(c, 'schedule.request', { partner: orgS, issueKey: CUST_ISSUE, milestoneRef: 'SUP-3' });

  /** S prepares its plan and sends the date to C, as the supplier's browser does. Returns the snapshot and the bound sent. */
  async function sSends(): Promise<{ snapshotId: string; days: number }> {
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(s, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await s.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const days = boundOf(snap);
    await call(s, 'schedule.submit', {
      partner: orgC,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
    return { snapshotId: snap.snapshotId, days };
  }

  /** The proof bodies S sent C so far, opened with C's own key (what a tester with C's secret could read). */
  async function sentToC(): Promise<{ scope: string; proof: WireBoundProof }[]> {
    const me = await siteIdentity(c.deps);
    return s.platform.http.sent
      .filter((r) => r.url === c.url && r.body !== undefined)
      .map((r) => ({ env: JSON.parse(r.body as string) as { type: string; body: string }, size: (r.body as string).length }))
      .filter(({ env }) => env.type === 'proof')
      .map(({ env, size }) => {
        expect(size).toBeLessThan(MAX_ENVELOPE_BYTES);
        return readSealedBody(env, me) as { scope: string; proof: WireBoundProof };
      });
  }

  const timelineC = async () => (await call(c, 'inspector.timeline', { partner: orgS, cursor: null })).items;
  const timelineS = async () => (await call(s, 'inspector.timeline', { partner: orgC, cursor: null })).items;
  const heldByC = async (): Promise<StoredProof[]> => (await c.store.list<StoredProof>('proof:')).map((r) => r.value);

  return { t, s, c, orgT, orgS, orgC, later, tSends, askC, sSends, sentToC, timelineC, timelineS, heldByC };
}

describe('the sub-supplier proves to the supplier (the ordinary flow) and the supplier plans with it', () => {
  it("S's snapshot uses T's verified bound as the duration of the task that waits on T", async () => {
    const { s, tSends, askC } = await setup();
    await askC();
    const beforeT = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(beforeT.tasks.filter((x) => x.active === 1).map((x) => x.durationDays)).toEqual([2, 3]); // the default, no date yet
    expect(boundOf(beforeT)).toBe(5);

    expect(await tSends()).toBe(7);
    const withT = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(withT.tasks.filter((x) => x.active === 1).map((x) => x.durationDays)).toEqual([2, 7]);
    expect(boundOf(withT)).toBe(10);
    expect((await loadSnap(s.deps, withT.snapshotId))?.upstream?.proofId).toBeTruthy();
    expect((await loadSnap(s.deps, beforeT.snapshotId))?.upstream).toBeUndefined();
  });

  it('S keeps what it needs to forward the proof, and the key T signed it with, but no name for T', async () => {
    const { s, tSends, orgT } = await setup();
    await tSends();
    const [held] = (await s.store.list<StoredProof>('proof:')).map((r) => r.value);
    expect(held?.forward?.proof.boundDays).toBe(7);
    expect(held?.forward?.proof.head.org).toBe(orgT);
    expect(held?.forward?.signKey).toBe((await getPartner(s.deps, orgT))?.signKey);
    expect(JSON.stringify(held?.forward)).not.toContain('sub.webtrigger'); // T's address is not part of what is forwarded
    expect(held?.forward?.proof.upstream).toBeUndefined();
  });
});

describe('S forwards T\'s proof inside its own, and C checks both', () => {
  it('C verifies the date and notes the sub-supplier on its linked issue, the list row and the Inspector', async () => {
    const { c, tSends, askC, sSends, timelineC, timelineS, orgT } = await setup();
    await tSends();
    await askC();
    const verifier: string[][] = [];
    c.deps.verifyGroth16 = async (_k, signals) => (verifier.push(signals), true);
    expect(await sSends()).toMatchObject({ days: 10 });

    expect(verifier).toHaveLength(2); // S's proof and T's, both against C's own key
    const rows = (await timelineC()).filter((r) => r.kind === 'proof');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.verifiedBound).toEqual({
      days: 10,
      issueKey: CUST_ISSUE,
      milestoneRef: expect.any(String) as string,
    });
    expect(rows[0]?.upstream).toEqual({ days: 7, org: orgT });
    expect(rows[0]?.costBits).toBe(COST_BOUND_BITS * 2);
    expect(c.platform.jira.comments).toHaveLength(1);
    expect(c.platform.jira.comments[0]?.text).toContain('within 10 working days');
    expect(c.platform.jira.comments[0]?.text).toContain('sub-supplier');
    expect(c.platform.jira.comments[0]?.text).toContain('within 7 working days');
    expect(c.platform.jira.comments[0]?.text).toContain('not a delivery guarantee');

    // S's own Inspector shows the same crossing, with the same cost (I-3).
    const sent = (await timelineS()).filter((r) => r.kind === 'proof');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.upstream).toEqual({ days: 7, org: orgT });
    expect(sent[0]?.costBits).toBe(COST_BOUND_BITS * 2);
    expect(sent[0]?.verifiedBound).toBeUndefined();
  });

  it('C is not paired with T and learns T only as a key: no name, no address, no record of T', async () => {
    const { c, tSends, askC, sSends, orgT, sentToC } = await setup();
    await tSends();
    await askC();
    await sSends();
    expect(await getPartner(c.deps, orgT)).toBeUndefined();
    expect((await c.store.list('partner:')).map((r) => r.key)).toHaveLength(1); // only S
    const [body] = await sentToC();
    expect(body?.proof.upstream?.proof.head.org).toBe(orgT);
    expect(JSON.stringify(body?.proof.upstream)).not.toContain('webtrigger');
  });

  it('charges the ticket twice the bound: one ladder value is S\'s, the other is T\'s, and both reach C', async () => {
    const { s, tSends, askC, sSends, orgC, orgS, t } = await setup();
    await tSends();
    await askC();
    await sSends();
    expect((await loadAccount(s.deps, orgC, `ticket:${CUST_ISSUE}`)).spentBits).toBe(COST_BOUND_BITS * 2);
    expect((await loadAccount(s.deps, orgC, 'relationship')).spentBits).toBe(COST_BOUND_BITS * 2);
    // T's own charge, for what it told S, is on T's ledger as before
    expect((await loadAccount(t.deps, orgS, `ticket:${SUP_ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
  });

  it('a date with no sub-supplier behind it costs one bound and carries nothing extra', async () => {
    const { s, c, askC, sSends, orgC, timelineC } = await setup();
    await askC();
    expect(await sSends()).toMatchObject({ days: 5 });
    expect((await loadAccount(s.deps, orgC, `ticket:${CUST_ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    const [row] = (await timelineC()).filter((r) => r.kind === 'proof');
    expect(row?.upstream).toBeUndefined();
    expect(c.platform.jira.comments[0]?.text).not.toContain('sub-supplier');
  });

  it('a two-hop date that does not fit the ticket budget is not sent, though a one-hop date would fit', async () => {
    const { s, c, tSends, askC, sSends } = await setup();
    await tSends();
    await askC();
    await call(s, 'gate.setPolicy', { scope: `ticket:${CUST_ISSUE}`, schemaId: 'har/1', budgetBits: COST_BOUND_BITS * 2 - 1 });
    await expect(sSends()).rejects.toThrow(/budget/);
    expect(c.platform.jira.comments).toHaveLength(0);
  });
});

describe('what C refuses (a proof with a bad sub-supplier proof is refused whole; nothing is stored or noted)', () => {
  /** A real two-hop body, taken from what S sent, for a test to change. C never saw it: the changed copy goes in directly. */
  async function twoHop() {
    const w = await setup();
    await w.tSends();
    await w.askC();
    w.c.deps.verifyGroth16 = async () => false; // the real send is not under test; keep the copy C stored out of the way
    await w.sSends();
    const [body] = await w.sentToC();
    if (body === undefined) throw new Error('S sent nothing');
    // The send above was refused by C (the verifier said no): C holds nothing yet and the open request is unanswered.
    expect(await w.heldByC()).toHaveLength(0);
    w.c.deps.verifyGroth16 = async () => true;
    const refused = async (wire: WireBoundProof): Promise<string | undefined> => {
      w.c.logs.length = 0;
      const ok = await handleProof(w.c.deps, w.orgS, wire);
      const line = w.c.logs.find((l) => l.includes('proof.rejected'));
      expect(await w.heldByC()).toHaveLength(ok ? 1 : 0);
      expect(w.c.platform.jira.comments).toHaveLength(ok ? 1 : 0);
      return ok ? undefined : (JSON.parse(line ?? '{}') as { reason?: string }).reason ?? 'malformed';
    };
    return { ...w, wire: body.proof, refused };
  }

  it('the untouched body is accepted (so each refusal below is about the one change made)', async () => {
    const { wire, refused } = await twoHop();
    expect(await refused(wire)).toBeUndefined();
  });

  it("S's date earlier than T's: it cannot include it", async () => {
    const { wire, refused } = await twoHop();
    const low: WireBoundProof = { ...wire, boundDays: 5, publicSignals: wire.publicSignals.map((x, i) => (i === 3 ? '5' : x)) };
    expect(await refused(low)).toBe('upstream-later-than-own');
  });

  it("T's key is not the key of the org its head names", async () => {
    const { wire, refused } = await twoHop();
    const other = await siteIdentity((await setup()).s.deps);
    expect(await refused({ ...wire, upstream: { ...(wire.upstream as NonNullable<typeof wire.upstream>), signKey: other.signKeyHex } })).toBe(
      'upstream-key-mismatch',
    );
  });

  it("T's head does not carry T's signature", async () => {
    const { wire, refused } = await twoHop();
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    const forged = { ...up.proof, head: { ...up.proof.head, size: up.proof.head.size + 1 } };
    expect(await refused({ ...wire, upstream: { ...up, proof: forged } })).toBe('upstream-bad-signature');
  });

  it("T's plan leaf is not in the log T's head commits to", async () => {
    const { wire, refused } = await twoHop();
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    const moved = { ...up.proof, leaf: { ...up.proof.leaf, subject: 'another-snapshot' } };
    expect(await refused({ ...wire, upstream: { ...up, proof: moved } })).toBe('upstream-leaf-not-in-log');
  });

  it("T's proof does not verify: S's own is fine, and the whole date is still refused", async () => {
    const { wire, refused, c } = await twoHop();
    const tSignals = (wire.upstream as NonNullable<typeof wire.upstream>).proof.publicSignals;
    c.deps.verifyGroth16 = async (_k, signals) => signals[0] !== tSignals[0];
    expect(await refused(wire)).toBe('upstream-proof-does-not-verify');
  });

  it("a circuit C does not accept in T's proof", async () => {
    const { wire, refused } = await twoHop();
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    expect(await refused({ ...wire, upstream: { ...up, proof: { ...up.proof, circuitId: 'd'.repeat(64) } } })).toBe(
      'upstream-unknown-circuit',
    );
  });

  it("S naming itself as its own sub-supplier", async () => {
    const { wire, refused, s } = await twoHop();
    const me = await siteIdentity(s.deps);
    const own: WireBoundProof = { ...wire };
    delete own.upstream;
    expect(await refused({ ...wire, upstream: { proof: own, signKey: me.signKeyHex } })).toBe('upstream-is-sender');
  });

  it('a sub-supplier proof that carries a sub-supplier of its own (more than two hops) is not a valid body', async () => {
    const { wire, refused } = await twoHop();
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    expect(await refused({ ...wire, upstream: { ...up, proof: { ...up.proof, upstream: up } } })).toBe('malformed');
  });

  it('a malformed sub-supplier field is not a valid body: bad key, missing proof, wrong type', async () => {
    const { wire, refused } = await twoHop();
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    expect(await refused({ ...wire, upstream: { ...up, signKey: 'zz' } })).toBe('malformed');
    expect(await refused({ ...wire, upstream: { signKey: up.signKey } as never })).toBe('malformed');
    expect(await refused({ ...wire, upstream: 'T' as never })).toBe('malformed');
  });

  it("T's cheap checks run before any Groth16 check", async () => {
    const { wire, refused, c } = await twoHop();
    let calls = 0;
    c.deps.verifyGroth16 = async () => (calls++, true);
    const up = wire.upstream as NonNullable<typeof wire.upstream>;
    await refused({ ...wire, upstream: { ...up, signKey: 'a'.repeat(64) } });
    expect(calls).toBe(0);
  });
});

describe('what S refuses to send, and when a sub-supplier date is no longer current', () => {
  it('S does not send a bound C would refuse: T\'s proof is checked on S before it leaves', async () => {
    const { s, c, tSends, askC, sSends, orgC } = await setup();
    await tSends();
    await askC();
    // T's proof is checked again at send time: if it no longer verifies here, nothing is sent or charged.
    const held = (await s.store.list<StoredProof>('proof:'))[0]?.value.forward?.proof.publicSignals[1];
    s.deps.verifyGroth16 = async (_k, signals) => signals[1] !== held;
    await expect(sSends()).rejects.toThrow(/upstream-proof-does-not-verify/);
    expect((await loadAccount(s.deps, orgC, `ticket:${CUST_ISSUE}`)).spentBits).toBe(0);
    expect(c.platform.jira.comments).toHaveLength(0);
  });

  it('a date older than one cadence is not used: S is told to ask T again, instead of planning with its own guess', async () => {
    const { s, tSends, later } = await setup();
    await tSends();
    later(HEARTBEAT_MS + 1);
    await expect(call(s, 'schedule.snapshot', { milestone: 'SUP-3' })).rejects.toThrow(/sub-supplier.*ask for a new one/);
  });

  it('a date exactly one cadence old is still current', async () => {
    const { s, tSends, later } = await setup();
    await tSends();
    later(HEARTBEAT_MS);
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(boundOf(snap)).toBe(10);
  });

  it('a newer date from T replaces the older one in the plan', async () => {
    const { s, t, tSends, later } = await setup();
    await tSends();
    later(1000);
    issue(t, 'TSUB-8', 8, []); // T slips: 8 + 3 days, so it now proves "within 14"
    expect(await tSends()).toBe(14);
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(snap.tasks.filter((x) => x.active === 1).map((x) => x.durationDays)).toEqual([2, 14]);
    expect(boundOf(snap)).toBe(21);
  });

  it('a partner that has been flagged for a fork is not a source of dates', async () => {
    const { s, tSends, orgT } = await setup();
    await tSends();
    await s.store.set(K.flag(orgT), { v: 1, reason: 'root-mismatch', at: 'x' });
    await expect(call(s, 'schedule.snapshot', { milestone: 'SUP-3' })).rejects.toThrow(/sub-supplier/);
  });

  it('two sub-suppliers\' dates in one plan are not sent together: Veil forwards one', async () => {
    const { s, t, tSends, orgT, orgS } = await setup();
    issue(s, 'SUP-3', 2, [SUP_ISSUE, 'SUP-5']);
    issue(s, 'SUP-5', null, []);
    await tSends();
    // a second date, for the other task
    await call(s, 'schedule.request', { partner: orgT, issueKey: 'SUP-5', milestoneRef: 'TSUB-9' });
    const snap = await call(t, 'schedule.snapshot', { milestone: 'TSUB-9' });
    const { inclusion } = await call(t, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await t.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(t, 'schedule.submit', {
      partner: orgS,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, boundOf(snap), inclusion.seq),
    });
    await expect(call(s, 'schedule.snapshot', { milestone: 'SUP-3' })).rejects.toThrow(/more than one/);
  });
});

describe('the daily check sees a sub-supplier date move the plan (flow §6.1)', () => {
  it('T slipping, and S taking the new date, moves the step S sent: the date is marked "refresh due"', async () => {
    const { s, t, tSends, askC, sSends, later } = await setup();
    await tSends();
    await askC();
    await sSends();
    later(HEARTBEAT_MS / 2);
    issue(t, 'TSUB-8', 8, []);
    await tSends(); // S holds T's new date of 14 from half a cadence ago
    later(HEARTBEAT_MS / 2 + HOUR);
    const out = await checkSentBounds(s.deps);
    expect(out).toMatchObject({ checked: 1, stale: 1 });
    expect(s.platform.jira.comments.some((x) => x.key === 'SUP-3')).toBe(true);
  });

  it('with no news from T the step stays, and nothing is marked', async () => {
    const { s, tSends, askC, sSends, later } = await setup();
    await tSends();
    await askC();
    await sSends();
    later(HEARTBEAT_MS);
    expect(await checkSentBounds(s.deps)).toMatchObject({ checked: 1, stale: 0 });
  });

  it("T's date aging out is a reason to refresh, not a silent change to S's own guess", async () => {
    const { s, tSends, askC, sSends, later } = await setup();
    await tSends();
    await askC();
    await sSends();
    later(HEARTBEAT_MS + HOUR);
    expect(await checkSentBounds(s.deps)).toMatchObject({ checked: 1, stale: 1 });
  });
});
