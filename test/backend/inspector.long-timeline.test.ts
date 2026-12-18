// Security follow-up RV-07. The screens and the agent tool work out "the newest verified date per milestone" from a partner's
// Inspector timeline, which pages oldest first. They used to stop after 20 pages (1,000 rows), so on a timeline that had grown
// past that (a paired partner can add a row per refused question) the newest dates were never read and an old date was shown
// as current, with no sign that anything was cut. They now read to the last page, and when a timeline is longer than the
// reader will take they say so instead of listing a date.
import { describe, expect, it } from 'vitest';
import { INSPECTOR_PAGE_SIZE, INSPECTOR_READ_MAX_PAGES, type Crossing, type CrossingPage } from '@veil/core';
import { mcpVerifiedDates } from '../../src/agent/mcp-tools';
import { callResolver } from '../../src/resolvers';
import { loadCrossings as loadStoredCrossings, recordCrossing } from '../../src/state/records';
import { TimelineTooLong, loadCrossings, receivedBounds } from '../../static/shared/received-bounds';
import type { Invoke } from '../../static/shared/bridge';
import { makeSite, pair, type Site } from './harness';

const USER = { accountId: 'acc-1' };
const ROWS_BEFORE_NEWEST = INSPECTOR_PAGE_SIZE * 20 + 100; // past the old 20-page cut

const proof = (ref: string, days: number) =>
  ({ kind: 'proof', ref, costBits: 4, verifiedBound: { days, issueKey: 'CUST-7', milestoneRef: 'SUP-3' } }) as const;

/** A customer site whose timeline for one partner holds an old date, a long run of refused questions, then a newer date. */
async function longTimeline(): Promise<{ owner: Site; askerOrg: string; invoke: Invoke }> {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgB: askerOrg } = await pair(owner, asker);
  owner.platform.jira.issues.set('CUST-7', { key: 'CUST-7', summary: 'x', resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
  await recordCrossing(owner.deps, askerOrg, proof('old', 10));
  for (let i = 0; i < ROWS_BEFORE_NEWEST; i++) {
    await recordCrossing(owner.deps, askerOrg, { kind: 'refusal', ref: `q${i}`, costBits: 0, rule: 'sealed-dependency' });
  }
  await recordCrossing(owner.deps, askerOrg, proof('new', 5));
  const invoke: Invoke = (name, request) => callResolver(owner.deps, name, request, USER);
  return { owner, askerOrg, invoke };
}

describe('a timeline longer than the old 20 pages (RV-07)', () => {
  it('is read to the last row, so the newest verified date is the one listed', async () => {
    const { owner, askerOrg, invoke } = await longTimeline();
    const rows = await loadCrossings(invoke, askerOrg);
    const stored = await loadStoredCrossings(owner.deps, askerOrg); // pairing wrote a few rows of its own first
    expect(stored.length).toBeGreaterThan(INSPECTOR_PAGE_SIZE * 20);
    expect(rows).toHaveLength(stored.length);
    expect(rows.map((c) => c.n)).toEqual(rows.map((_, i) => i));
    expect(receivedBounds(rows).map((b) => `${b.issueKey}:${b.milestoneRef}:${b.days}`)).toEqual(['CUST-7:SUP-3:5']);
  }, 120_000);

  it('veil-verified-dates lists the newest date too, not the one from the oldest rows', async () => {
    const { owner, askerOrg } = await longTimeline();
    const r = await mcpVerifiedDates(owner.deps, { partner: askerOrg }, USER);
    if (!r.ok) throw new Error(r.error);
    expect(r.dates.map((d) => d.workingDays)).toEqual([5]);
  }, 120_000);
});

describe('a timeline longer than the reader will take (RV-07)', () => {
  const endless: Invoke = (_name, request) => {
    const at = Number((request as { cursor: string | null }).cursor ?? 0);
    const items: Crossing[] = Array.from({ length: INSPECTOR_PAGE_SIZE }, (_, i) => ({ n: at + i, at: 'x', kind: 'probe', ref: 'r', costBits: 0 }));
    return Promise.resolve({ items, next: String(at + INSPECTOR_PAGE_SIZE) } satisfies CrossingPage as never);
  };

  it('stops at INSPECTOR_READ_MAX_PAGES pages and says so, rather than listing dates from part of it', async () => {
    let pages = 0;
    const counted: Invoke = (name, request) => {
      pages++;
      return endless(name, request);
    };
    await expect(loadCrossings(counted, '0'.repeat(32))).rejects.toBeInstanceOf(TimelineTooLong);
    expect(pages).toBe(INSPECTOR_READ_MAX_PAGES);
  });

  it('the error reads as plain words, and carries the row count it stopped at', async () => {
    const e = await loadCrossings(endless, '0'.repeat(32)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TimelineTooLong);
    expect((e as Error).message).toContain(String(INSPECTOR_READ_MAX_PAGES * INSPECTOR_PAGE_SIZE));
    expect((e as Error).message).toMatch(/too long/);
  });
});
