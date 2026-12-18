// P1 item 3: the snapshot carries who each issue is assigned to, as small numbers. The account id is read from Jira with the
// same request as the estimate and the links, and it goes no further than the backend's graph builder.
import { describe, expect, it } from 'vitest';
import { K } from '../../src/state/keys';
import { call, makeSite, type Site } from './harness';

const ANN = '5b10ac8d82e05b22cc7d4ef5';
const BOB = '712020:0f1e2d3c-aaaa-bbbb-cccc-ddddeeeeffff';

function seed(s: Site, assignees: Record<string, string | null | undefined>): void {
  const issue = (key: string, days: number, blockedBy: string[]) =>
    s.platform.jira.issues.set(key, {
      key,
      summary: key,
      resolved: false,
      remainingSeconds: days * 8 * 3600,
      blockedBy,
      blocks: [],
      ...(assignees[key] === undefined ? {} : { assignee: assignees[key] }),
    });
  issue('SUP-3', 1, ['SUP-1', 'SUP-2']);
  issue('SUP-2', 3, []);
  issue('SUP-1', 3, []);
}

describe('schedule.snapshot: assignees', () => {
  it('numbers the assignees on the tasks and keeps the account ids out of the snapshot and its record', async () => {
    const s = makeSite('sup');
    seed(s, { 'SUP-1': ANN, 'SUP-2': ANN, 'SUP-3': BOB });
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    // Reading order: the milestone first, then its blockers as they are found.
    expect(snap.tasks.filter((t) => t.active === 1).map((t) => t.assignee)).toEqual([1, 2, 2]);
    const stored = await s.store.get(K.snap(snap.snapshotId));
    for (const wire of [JSON.stringify(snap), JSON.stringify(stored)]) {
      expect(wire).not.toContain(ANN);
      expect(wire).not.toContain(BOB);
    }
  });

  it('leaves every task at 0 when Jira has no assignee for any issue', async () => {
    const s = makeSite('sup');
    seed(s, { 'SUP-1': null });
    const snap = await call(s, 'schedule.snapshot', { milestone: 'SUP-3' });
    expect(snap.tasks.every((t) => t.assignee === 0)).toBe(true);
  });
});
