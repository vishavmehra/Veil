// P2 what-if ladder: `schedule.snapshot` also returns the issue key of each task, so the supplier's own screen can say
// "SUP-1" and not "task 0". The keys go to the supplier's browser only: they are not stored with the snapshot and are not
// part of anything the commitment, the proof or a partner sees.
import { describe, expect, it } from 'vitest';
import { K } from '../../src/state/keys';
import { call, makeSite, type Site } from './harness';

function seed(s: Site): void {
  const issue = (key: string, days: number, blockedBy: string[]) =>
    s.platform.jira.issues.set(key, { key, summary: key, resolved: false, remainingSeconds: days * 8 * 3600, blockedBy, blocks: [] });
  issue('SUP-3', 1, ['SUP-1', 'SUP-2']);
  issue('SUP-2', 3, ['SUP-1']);
  issue('SUP-1', 3, []);
}

describe('schedule.snapshot: keys', () => {
  it('names each task by its issue key, in the order of the task list', async () => {
    const s = makeSite('sup');
    seed(s);
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    const active = snap.tasks.filter((t) => t.active === 1).length;
    expect(snap.keys).toHaveLength(active);
    expect(new Set(snap.keys).size).toBe(active); // a key once, even though SUP-1 is reached by two links
    expect(snap.keys?.[snap.milestoneIdx]).toBe('SUP-3');
    // The task a key names is the one the plan holds.
    const at = (key: string) => snap.tasks[(snap.keys ?? []).indexOf(key)];
    expect(at('SUP-1')).toMatchObject({ durationDays: 3, active: 1 });
    expect(at('SUP-3')).toMatchObject({ durationDays: 1, active: 1 });
  });

  it('keeps the keys out of the stored snapshot, so nothing built from it can carry them', async () => {
    const s = makeSite('sup');
    seed(s);
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    const stored = JSON.stringify(await s.store.get(K.snap(snap.snapshotId)));
    expect(stored).not.toContain('"keys"');
    // The record already names the milestone it was asked for (`issueKey`); it names no other issue.
    expect(stored).not.toContain('SUP-1');
    expect(stored).not.toContain('SUP-2');
  });
});
