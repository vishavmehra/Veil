// P1 item 3 (task p1-staffed-switch): a verified date says what its own circuit shows. The customer's site picks the Jira
// comment, the Teamwork Graph text and the row its screen reads by the id of the key the proof names, never by the circuit
// this site itself proves with: a partner on an earlier version sends parallel dates. The Groth16 check is the harness fake;
// the same path with real proofs is test/circuits/backend.verify*.test.ts.
import { describe, expect, it } from 'vitest';
import { K } from '../../src/state/keys';
import { PINNED_CIRCUIT_ID, PINNED_STAFFED_CIRCUIT_ID } from '../../src/store/vkey';
import { boundComment } from '../../src/text';
import { COPY } from '../../static/shared/copy';
import { call, makeSite, pair } from './harness';

async function dateWith(circuitId: string) {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  sup.platform.jira.issues.set('SUP-3', { key: 'SUP-3', summary: 'SUP-3', resolved: false, remainingSeconds: 2 * 8 * 3600, blockedBy: [], blocks: [] });
  for (const s of [sup, cust]) s.vkey.value = { vkey: {}, circuitIds: [circuitId] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-3' });
  const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
  const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
  const commitment = (await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId)))?.commitment ?? '';
  await call(sup, 'schedule.submit', {
    partner: orgCust,
    proof: {
      id: 'browser-id',
      circuitId,
      head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
      snapshotLeaf: { seq: inclusion.seq, size: 1, path: [] },
      commitment,
      boundDays: 3,
      proof: { pi_a: ['1', '2', '1'] },
      publicSignals: [commitment, snap.milestoneRef, String(snap.milestoneIdx), '3'],
    },
  });
  const rows = (await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null })).items;
  return { asOf: new Date(sup.clock.now).toISOString().slice(0, 10), comments: cust.platform.jira.comments.map((c) => c.text), row: rows.find((r) => r.kind === 'proof') };
}

describe('the statement a verified date carries, by the key its proof names', () => {
  it('a date from the staffed circuit: the staffed comment, with what it does not show, and a row that says staffed', async () => {
    const { asOf, comments, row } = await dateWith(PINNED_STAFFED_CIRCUIT_ID);
    expect(comments).toEqual([boundComment(3, asOf, undefined, 'staffed')]);
    expect(comments[0]).toContain(COPY['tx.bound.staffed']);
    expect(comments[0]).toContain(COPY['tx.bound.staffed.not']);
    expect(comments[0]).not.toContain(COPY['tx.bound.parallel']);
    expect(row?.verifiedBound).toEqual({ days: 3, issueKey: 'CUST-7', milestoneRef: expect.any(String) as string, circuit: 'staffed' });
  });

  it('a date from the parallel circuit: the parallel comment and a row that says parallel', async () => {
    const { asOf, comments, row } = await dateWith(PINNED_CIRCUIT_ID);
    expect(comments).toEqual([boundComment(3, asOf, undefined, 'parallel')]);
    expect(comments[0]).toContain(COPY['tx.bound.parallel']);
    expect(comments[0]).not.toContain(COPY['tx.bound.staffed']);
    expect(row?.verifiedBound?.circuit).toBe('parallel');
  });

  it('an id no key is pinned for (a fake) gets the weaker, parallel wording and no circuit on the row', async () => {
    const { asOf, comments, row } = await dateWith('c'.repeat(64));
    expect(comments).toEqual([boundComment(3, asOf)]);
    expect(row?.verifiedBound?.circuit).toBeUndefined();
  });
});
