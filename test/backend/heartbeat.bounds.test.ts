// Slip propagation on the real heartbeat (design-doc B6 to B8, flow §6.1, roadmap P1 #1, AT-13 backend half).
// The scheduled trigger cannot prove (the key and the plan's salt are used in the supplier's browser), so it does what the
// design gives it: re-read the plan behind each bound that was sent, compare the ladder step, and when the step moved mark
// the bound "refresh due". It sends nothing. The supplier's browser then proves; the customer's site accepts the newer
// plan on the same open request and says on the linked issue what changed.
import { describe, expect, it } from 'vitest';
import { COST_BOUND_BITS, HEARTBEAT_MS, type BoundProof } from '@veil/core';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { call, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';
const HOUR = 3_600_000;

const issue = (s: Site, key: string, days: number, blockedBy: string[], resolved = false): void => {
  s.platform.jira.issues.set(key, {
    key,
    summary: key,
    resolved,
    remainingSeconds: days * 8 * 3600,
    blockedBy,
    blocks: [],
  });
};

/** SUP-3 (2 days) waits for SUP-2 (3 days): the plan fits under 5 working days. */
function seedPlan(s: Site): void {
  issue(s, 'SUP-3', 2, ['SUP-2']);
  issue(s, 'SUP-2', 3, ['SUP-1']);
  issue(s, 'SUP-1', 9, [], true);
}

/** A blocker with a 4-day estimate is added to the milestone: the longest path is now 6 days, so 7. */
function slip(s: Site): void {
  issue(s, 'SUP-4', 4, []);
  issue(s, 'SUP-3', 2, ['SUP-2', 'SUP-4']);
}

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

async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  seedPlan(sup);
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });

  /** What `sendVerifiedDate` asks the backend to do, minus the browser's proving. Returns the snapshot id. */
  const sendDate = async (days: number): Promise<string> => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
    return snap.snapshotId;
  };
  const sentBounds = async () =>
    ((await call(sup, 'partner.list', {})).sentBounds ?? []).filter((b) => b.partner === orgCust);
  const later = (ms: number): void => {
    sup.clock.now += ms;
    cust.clock.now += ms;
  };
  const heldBounds = async (): Promise<string[]> =>
    (await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null })).items.flatMap((c) =>
      c.verifiedBound === undefined ? [] : [`${c.verifiedBound.issueKey}:${c.verifiedBound.days}`],
    );
  return { sup, cust, orgSup, orgCust, sendDate, sentBounds, later, heldBounds };
}

describe('what a sent bound remembers', () => {
  it('records the step, the milestone and the snapshot, so the daily check has something to compare with', async () => {
    const { sendDate, sentBounds, sup, orgCust } = await setup();
    const snapshotId = await sendDate(5);
    expect(await sentBounds()).toEqual([
      { partner: orgCust, milestone: 'SUP-3', snapshotId, days: 5, sentAt: new Date(sup.clock.now).toISOString() },
    ]);
  });

  it('a fresh request from the customer starts over: nothing is remembered as sent until it is answered', async () => {
    const { sendDate, sentBounds, cust, orgSup, later } = await setup();
    await sendDate(5);
    later(1000);
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
    expect(await sentBounds()).toEqual([]);
  });
});

describe('the heartbeat checks a sent bound once per cadence and sends nothing', () => {
  it('does not re-read the plan before a full cadence has passed', async () => {
    const { sup, sendDate, later } = await setup();
    await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS - 1);
    sup.platform.jira.reads.length = 0;
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 0, stale: 0 });
    expect(sup.platform.jira.reads).toHaveLength(0);
  });

  it('an unchanged plan: checked, not marked, nothing sent, nothing charged, and not re-read until the next cadence', async () => {
    const { sup, cust, orgCust, sendDate, sentBounds, later } = await setup();
    await sendDate(5);
    const sentBefore = sup.platform.http.sent.length;
    later(HEARTBEAT_MS);
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 0 });
    expect((await sentBounds())[0]?.refreshDueSince).toBeUndefined();
    expect(sup.platform.jira.comments).toHaveLength(0);
    expect(sup.platform.http.sent).toHaveLength(sentBefore);
    expect(cust.platform.jira.comments).toHaveLength(1); // only the first date's note
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);

    later(HOUR);
    sup.platform.jira.reads.length = 0;
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 0 });
    expect(sup.platform.jira.reads).toHaveLength(0);
  });

  it('a slipped plan: marked refresh-due, the supplier is told once on its own milestone issue, nothing crosses', async () => {
    const { sup, cust, orgSup, orgCust, sendDate, sentBounds, later, heldBounds } = await setup();
    await sendDate(5);
    const sentBefore = sup.platform.http.sent.length;
    const crossingsBefore = (await call(sup, 'inspector.timeline', { partner: orgCust, cursor: null })).items.length;
    slip(sup);
    later(HEARTBEAT_MS);

    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 1 });
    const [row] = await sentBounds();
    expect(row).toMatchObject({ milestone: 'SUP-3', days: 5 });
    expect(row?.refreshDueSince).toBe(new Date(sup.clock.now).toISOString());

    // The supplier's own milestone issue gets one note; it names no partner and no date.
    expect(sup.platform.jira.comments).toHaveLength(1);
    expect(sup.platform.jira.comments[0]?.key).toBe('SUP-3');
    expect(sup.platform.jira.comments[0]?.text).not.toMatch(/[0-9]/);

    // Nothing was sent: no request left this site, no crossing, no charge, and the customer still holds the old date.
    expect(sup.platform.http.sent).toHaveLength(sentBefore);
    expect((await call(sup, 'inspector.timeline', { partner: orgCust, cursor: null })).items).toHaveLength(crossingsBefore);
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    expect(await heldBounds()).toEqual([`${ISSUE}:5`]);
    expect(cust.platform.jira.comments).toHaveLength(1);

    // Checked again a cadence later and still moved: still due, and the supplier is not told a second time.
    later(HEARTBEAT_MS);
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 1 });
    expect(sup.platform.jira.comments).toHaveLength(1);
    expect((await sentBounds())[0]?.refreshDueSince).toBe(row?.refreshDueSince); // since when, not since the last look
    void orgSup;
  });

  it('a plan that moved and then moved back clears the marker without anything being sent', async () => {
    const { sup, sendDate, sentBounds, later } = await setup();
    await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS);
    await onHeartbeat(sup.deps);
    expect((await sentBounds())[0]?.refreshDueSince).toBeDefined();

    seedPlan(sup);
    sup.platform.jira.issues.delete('SUP-4');
    later(HEARTBEAT_MS);
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 0 });
    expect((await sentBounds())[0]?.refreshDueSince).toBeUndefined();
  });

  it('a plan beyond the top step, or one with a loop, also needs a refresh: no step can be proven for it', async () => {
    const { sup, sendDate, sentBounds, later } = await setup();
    await sendDate(5);
    issue(sup, 'SUP-2', 200, ['SUP-1']); // far beyond 56 days
    later(HEARTBEAT_MS);
    expect(await onHeartbeat(sup.deps)).toMatchObject({ stale: 1 });
    expect((await sentBounds())[0]?.refreshDueSince).toBeDefined();
  });

  it('a plan that cannot be read right now is not marked, and is tried again at the next hourly run', async () => {
    const { sup, sendDate, sentBounds, later } = await setup();
    await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS);
    const original = sup.platform.jira.getIssue.bind(sup.platform.jira);
    sup.platform.jira.getIssue = async () => {
      throw new Error('jira: issue read failed with status 503');
    };
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 0, stale: 0 });
    expect((await sentBounds())[0]?.refreshDueSince).toBeUndefined();
    expect(sup.logs.some((l) => l.includes('heartbeat.bound_unreadable'))).toBe(true);

    sup.platform.jira.getIssue = original;
    later(HOUR);
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 1 });
  });

  it('reads as the app (no user is present in a trigger) and logs ids and counts only', async () => {
    const { sup, sendDate, later } = await setup();
    await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS);
    sup.platform.jira.reads.length = 0;
    await onHeartbeat(sup.deps);
    expect(sup.platform.jira.reads.length).toBeGreaterThan(0);
    expect(sup.platform.jira.reads.every((r) => r.as === 'app')).toBe(true);
    for (const line of sup.logs.filter((l) => l.includes('heartbeat'))) {
      expect(line).not.toMatch(/SUP-[0-9]/);
    }
  });
});

describe('the supplier refreshes after the heartbeat marked the bound (B7), the customer verifies (B8)', () => {
  it('a newer plan answers the same open request: new date, "was" on the linked issue, charged again, history extended', async () => {
    const { sup, cust, orgCust, sendDate, sentBounds, later, heldBounds } = await setup();
    await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS);
    await onHeartbeat(sup.deps);

    // The supplier's browser re-plans and sends; the customer does not have to ask again.
    const snapshotId = await sendDate(7);
    expect(await heldBounds()).toEqual([`${ISSUE}:5`, `${ISSUE}:7`]);
    expect(cust.platform.jira.comments).toHaveLength(2);
    expect(cust.platform.jira.comments[0]?.text).toContain('within 5 working days');
    expect(cust.platform.jira.comments[1]?.text).toContain('within 7 working days');
    expect(cust.platform.jira.comments[1]?.text).toContain('was within 5');
    expect(cust.platform.jira.comments[1]?.text).toContain('as of 2026-12-18');
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBe(2 * COST_BOUND_BITS);

    // The marker is gone and the remembered step is the new one.
    expect(await sentBounds()).toEqual([
      expect.objectContaining({ milestone: 'SUP-3', snapshotId, days: 7 }),
    ]);
    expect((await sentBounds())[0]?.refreshDueSince).toBeUndefined();

    // The customer extended its pin of the supplier's log consistently; nothing was rejected.
    expect(cust.logs.some((l) => l.includes('proof.rejected'))).toBe(false);
    expect(await cust.store.list('proof:')).toHaveLength(2);
  });

  it('the same plan sent twice, or an older plan after a newer one, is dropped: an open request is not a replay door', async () => {
    const { sup, cust, orgCust, later, heldBounds } = await setup();
    const oldSnap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    await call(sup, 'schedule.commit', { snapshotId: oldSnap.snapshotId });
    later(1000);
    const newSnap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    await call(sup, 'schedule.commit', { snapshotId: newSnap.snapshotId });
    const send = async (snap: typeof oldSnap, days: number): Promise<void> => {
      const stored = await sup.store.get<{ commitment: string; logSeq: number }>(K.snap(snap.snapshotId));
      await call(sup, 'schedule.submit', {
        partner: orgCust,
        proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, stored?.logSeq ?? 0),
      });
    };
    await send(newSnap, 5);
    await send(oldSnap, 7); // older than the one the customer already holds
    await send(newSnap, 5); // the same one again
    expect(await heldBounds()).toEqual([`${ISSUE}:5`]);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.logs.filter((l) => l.includes('already-answered'))).toHaveLength(2);
  });

  it('schedule.refresh on the sent snapshot clears the marker: the browser found the step unchanged', async () => {
    const { sup, sendDate, sentBounds, later } = await setup();
    const snapshotId = await sendDate(5);
    slip(sup);
    later(HEARTBEAT_MS);
    await onHeartbeat(sup.deps);
    expect((await sentBounds())[0]?.refreshDueSince).toBeDefined();

    expect(await call(sup, 'schedule.refresh', { snapshotId, unchanged: true })).toEqual({ ok: true });
    expect((await sentBounds())[0]?.refreshDueSince).toBeUndefined();
    later(HEARTBEAT_MS - 1); // refreshed just now: not due again for a full cadence
    sup.platform.jira.reads.length = 0;
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 0 });
  });
});

describe('the heartbeat still does its other jobs', () => {
  it('a site with no sent bounds runs as before and reports no checks', async () => {
    const s = makeSite('lone');
    expect(await onHeartbeat(s.deps)).toMatchObject({ flushed: 0, expired: 0, checked: 0, stale: 0 });
  });
});
