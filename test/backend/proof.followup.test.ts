// Security follow-up, RV-10. After D-62 an open request stays open for a strictly newer plan, so a paired supplier can build a
// fresh snapshot in its own log every second and send each one: every accepted proof is stored, listed as a crossing and
// noted as a Jira comment on the customer's linked issue. The same plan again, or an older one, was already refused. A newer
// one is now also refused until MIN_PROOF_GAP_MS has passed on the CUSTOMER's clock since it accepted the last one for the same
// request, so the sender's own claims about time (the leaf's plan day) cannot be used to beat the gap.
import { describe, expect, it } from 'vitest';
import { MIN_PROOF_GAP_MS, type BoundProof } from '@veil/core';
import { K } from '../../src/state/keys';
import { call, makeSite, pair } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';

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
  sup.platform.jira.issues.set('SUP-3', { key: 'SUP-3', summary: 'm', resolved: false, remainingSeconds: 2 * 8 * 3600, blockedBy: [], blocks: [] });
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  const request = (): Promise<unknown> => call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  await request();
  const sendDate = async (days: number): Promise<void> => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
  };
  const later = (ms: number): void => {
    sup.clock.now += ms;
    cust.clock.now += ms;
  };
  const held = async (): Promise<number> => (await cust.store.list('proof:')).length;
  return { sup, cust, request, sendDate, later, held };
}

describe('newer proofs for an open request need a minimum gap on the customer clock (RV-10)', () => {
  it('a strictly newer plan sent too soon after the last accepted proof is dropped: nothing stored, no comment', async () => {
    const { cust, sendDate, later, held } = await setup();
    await sendDate(5);
    later(1000); // a newer plan day, but the customer accepted the last proof one second ago
    await sendDate(7);
    later(1000);
    await sendDate(10);
    expect(await held()).toBe(1);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.logs.filter((l) => l.includes('too-soon'))).toHaveLength(2);
  });

  it('after the gap a newer plan is accepted again, and the history keeps both (as heartbeat.bounds.test.ts expects)', async () => {
    const { cust, sendDate, later, held } = await setup();
    await sendDate(5);
    later(MIN_PROOF_GAP_MS);
    await sendDate(7);
    expect(await held()).toBe(2);
    expect(cust.platform.jira.comments).toHaveLength(2);
    expect(cust.platform.jira.comments[1]?.text).toContain('was within 5');
  });

  it('a fresh request starts the count again: the first proof for it is never held back', async () => {
    const { cust, request, sendDate, later, held } = await setup();
    await sendDate(5);
    later(1000);
    await request();
    await sendDate(7); // a new request: nothing to be "too soon" after
    expect(cust.logs.some((l) => l.includes('too-soon'))).toBe(false);
    expect(await held()).toBe(2);
    expect(cust.platform.jira.comments).toHaveLength(2);
  });
});
