// Security review p1, bound requests. A paired customer can send a bound request for any decimal milestone reference, one
// stored record each, at the inbound rate (120 a minute) for as long as the pairing stands. Every record is read again by
// the daily heartbeat and by `partner.list`, so an unbounded count is slow storage growth turning into slow scans.
import { describe, expect, it } from 'vitest';
import { handleBoundRequest, listBoundRequestsIn } from '../../src/resolvers/schedule';
import { makeSite, pair } from './harness';

// CONFIG-GAP in src/resolvers/schedule.ts: a supplier's milestones are issues in its own Jira; a customer asking about
// hundreds of them over the life of one pairing is generous, thousands is a flood.
const CAP = 256;

describe('bound requests from one partner are bounded', () => {
  it('keeps at most one record per milestone, and at most CAP milestones per partner', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgB: orgCust } = await pair(sup, cust);
    for (let i = 0; i < CAP; i++) {
      expect(await handleBoundRequest(sup.deps, orgCust, { milestoneRef: String(i + 1), issueKey: 'CUST-7' })).toBe(true);
    }
    // One more milestone is refused...
    expect(await handleBoundRequest(sup.deps, orgCust, { milestoneRef: String(CAP + 1), issueKey: 'CUST-7' })).toBe(false);
    expect(await listBoundRequestsIn(sup.deps, orgCust)).toHaveLength(CAP);
    // ...but asking again about one it already holds still works (the customer's own re-request).
    expect(await handleBoundRequest(sup.deps, orgCust, { milestoneRef: '1', issueKey: 'CUST-8' })).toBe(true);
    const again = (await listBoundRequestsIn(sup.deps, orgCust)).find((r) => r.ref === '1');
    expect(again?.rec.issueKey).toBe('CUST-8');
  }, 60_000);
});
