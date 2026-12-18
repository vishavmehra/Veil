// P1 item 3 with the switch on (mocked, so it holds whatever the shipped BOUND_CIRCUIT is). When this site proves with the staffed
// circuit, the backend commits the person on each task, says so in `schedule.snapshot`, and the daily check compares the
// staffed plan. The browser half (plan, witness, prove) runs against these records in test/circuits/backend.verify.staffed.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  BOUND_CIRCUIT: 'staffed',
}));

const { BOUND_CIRCUIT, HEARTBEAT_MS, commit } = await import('@veil/core');
const { poseidonChain } = await import('@veil/crypto');
const { K } = await import('../../src/state/keys');
const { onHeartbeat } = await import('../../src/triggers/heartbeat');
const { call, makeSite, pair } = await import('./harness');
type Site = ReturnType<typeof makeSite>;

function seed(s: Site): void {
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

describe('schedule.snapshot with the staffed circuit', () => {
  it('commits the person on each task and says which circuit the plan is for', async () => {
    expect(BOUND_CIRCUIT).toBe('staffed');
    const s = makeSite('sup');
    seed(s);
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(snap.circuit).toBe('staffed');
    expect(snap.tasks.filter((t) => t.active === 1).map((t) => t.assignee)).toEqual([0, 1, 1]);

    const stored = await s.store.get<{ commitment: string; circuit: string }>(K.snap(snap.snapshotId));
    const args = [poseidonChain, BigInt(snap.salt), BigInt(snap.milestoneRef), snap.milestoneIdx, snap.tasks, snap.edges] as const;
    expect(stored?.circuit).toBe('staffed');
    expect(stored?.commitment).toBe(commit(...args, 'staffed').toString());
    expect(stored?.commitment).not.toBe(commit(...args, 'parallel').toString());
  });
});

describe('the daily check with the staffed circuit', () => {
  it('compares the staffed plan: a 7-day staffed step stays current although the parallel plan fits 5', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
    seed(sup);
    const id = 'c'.repeat(64);
    // Each site asks for the key of the circuit the proof names (a site verifies both circuits' proofs).
    const asked: (string | undefined)[] = [];
    for (const site of [sup, cust]) {
      site.deps.loadVkey = async (circuitId) => {
        asked.push(circuitId);
        return { vkey: {}, circuitIds: [id] };
      };
    }
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-3' });
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const commitment = stored?.commitment ?? '';
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: {
        id: 'browser-id',
        circuitId: id,
        head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
        snapshotLeaf: { seq: inclusion.seq, size: 1, path: [] },
        commitment,
        boundDays: 7,
        proof: { pi_a: ['1', '2', '1'] },
        publicSignals: [commitment, snap.milestoneRef, String(snap.milestoneIdx), '7'],
      },
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((a) => a === id)).toBe(true);
    sup.clock.now += HEARTBEAT_MS;
    cust.clock.now += HEARTBEAT_MS;
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 0 });
  });
});
