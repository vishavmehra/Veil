// AT-13 end to end on fakes: a blocking task is added at the supplier (as Jira events, so the witness log grows), the
// heartbeat runs, the supplier's browser re-plans and sends a newer date, and the customer's linked issue says so. What
// `test/backend/heartbeat.bounds.test.ts` does not show and this does: the log grew through the real issue-event path,
// and the customer's pinned head moved from the old size to the new one with a consistency proof that verifies on its
// own. Real Groth16 for the first date is `test/circuits/backend.verify.test.ts`; the heartbeat cannot prove (the key
// and salt are used in the supplier's browser), so "a new bound arrives" is always the browser's step after the check.
import { HEARTBEAT_MS, verifyConsistency } from '@veil/core';
import { hashNode } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { consistencyFor, headAt, headSigOk, leafAt } from '../../src/resolvers/log';
import { siteIdentity } from '../../src/state/identity';
import { getFlag, getPartner } from '../../src/state/partners';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { onIssueEvent } from '../../src/triggers/issueEvents';
import { boundHistory } from '../../static/shared/demo-supplier';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { call } from '../backend/harness';
import { addBlockingTask, DATE_ISSUE, fakeProve, invokeOn, MILESTONE, pairForDates } from './support';

describe('AT-13: a slip at the supplier reaches the customer as a newer date and a consistently extended head', () => {
  it('blocking task added, heartbeat run, new bound sent: the issue is flagged and the pinned head moved consistently', async () => {
    const { sup, cust, orgSup, orgCust } = await pairForDates();
    expect(await sendVerifiedDate(invokeOn(sup), fakeProve, orgCust, MILESTONE)).toEqual({ kind: 'sent', boundDays: 5 });
    const pinBefore = (await getPartner(cust.deps, orgSup))?.pinnedHead;
    expect(pinBefore?.size).toBeGreaterThan(0);
    const logBefore = pinBefore?.size ?? 0;

    // 1. The supplier adds a blocking task: Jira says an issue was created and linked; the plan itself changes in Jira.
    addBlockingTask(sup);
    expect(await onIssueEvent(sup.deps, { eventType: 'avi:jira:created:issue', issue: { id: '10004' }, changelog: { id: 'c-100', items: [] }, atlassianId: 'acc-1' })).toBe(1);
    expect(await onIssueEvent(sup.deps, { eventType: 'avi:jira:updated:issue', issue: { id: '10003' }, changelog: { id: 'c-101', items: [{ field: 'Link' }] }, atlassianId: 'acc-1' })).toBe(1);
    expect(((await call(sup, 'log.head', {})).size)).toBe(logBefore + 2); // the log grew by exactly those two events

    // 2. The heartbeat finds the sent date no longer holds. It marks it and sends nothing.
    sup.clock.now += HEARTBEAT_MS;
    cust.clock.now += HEARTBEAT_MS;
    const sentBefore = sup.platform.http.sent.length;
    expect(await onHeartbeat(sup.deps)).toMatchObject({ checked: 1, stale: 1 });
    expect(sup.platform.http.sent).toHaveLength(sentBefore);
    const due = ((await call(sup, 'partner.list', {})).sentBounds ?? []).filter((b) => b.partner === orgCust);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ milestone: MILESTONE, days: 5 });
    expect(due[0]?.refreshDueSince).toBeDefined();

    // 3. The supplier's browser re-plans, proves and sends the newer date on the same open request.
    const last = due[0] === undefined ? undefined : { snapshotId: due[0].snapshotId, days: due[0].days };
    expect(await sendVerifiedDate(invokeOn(sup), fakeProve, orgCust, MILESTONE, undefined, last)).toEqual({ kind: 'sent', boundDays: 7 });

    // The customer: the new date is held next to the old one, and the linked issue says what changed.
    const rows = (await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null })).items;
    expect(boundHistory(rows, DATE_ISSUE)).toEqual([5, 7]);
    expect(cust.platform.jira.comments.map((c) => c.key)).toEqual([DATE_ISSUE, DATE_ISSUE]);
    expect(cust.platform.jira.comments[1]?.text).toContain('within 7 working days');
    expect(cust.platform.jira.comments[1]?.text).toContain('was within 5');

    // The old head was extended, not replaced: the pin is the supplier's own signed head of the larger size, and a
    // consistency proof between the two verifies against both signed roots, with the two issue events in between.
    const pinAfter = (await getPartner(cust.deps, orgSup))?.pinnedHead;
    expect(pinBefore).toBeDefined();
    expect(pinAfter?.size).toBeGreaterThan(logBefore + 2); // two events and the new snapshot leaf
    expect(pinAfter).toEqual(await headAt(sup.deps, pinAfter?.size ?? -1));
    const key = (await siteIdentity(sup.deps)).signKeyHex;
    expect(pinBefore !== undefined && headSigOk(key, pinBefore)).toBe(true);
    expect(pinAfter !== undefined && headSigOk(key, pinAfter)).toBe(true);
    if (pinBefore === undefined || pinAfter === undefined) throw new Error('no pin');
    const proof = await consistencyFor(sup.deps, pinBefore.size, pinAfter.size);
    expect(verifyConsistency(BigInt(pinBefore.root), BigInt(pinAfter.root), proof, hashNode)).toBe(true);
    expect([(await leafAt(sup.deps, logBefore))?.type, (await leafAt(sup.deps, logBefore + 1))?.type]).toEqual(['issue.created', 'issue.link']);
    expect((await leafAt(sup.deps, pinAfter.size - 1))?.type).toBe('snapshot.schedule');
    expect(cust.logs.some((l) => l.includes('head.rejected') || l.includes('proof.rejected'))).toBe(false);
    expect(await getFlag(cust.deps, orgSup)).toBeUndefined(); // the supplier was not flagged for a fork or a rollback
  });
});
