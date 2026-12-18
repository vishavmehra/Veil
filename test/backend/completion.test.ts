// P2 evidence-backed completion, both sites (docs/plans/p2-evidence-completion.md). The supplier's daily check finds the
// milestone it sent a date for resolved, writes one completion leaf to its witness log and sends the customer a notice with
// that leaf and its inclusion path; the customer verifies it against the head it pinned and records the day. Two fake sites
// talk through their real inbound handlers; only the browser's proving is replaced (as in heartbeat.bounds.test.ts).
import { describe, expect, it } from 'vitest';
import {
  COMPLETION_WINDOW_DAYS,
  COST_BOUND_BITS,
  COST_COMPLETION_BITS,
  HEARTBEAT_MS,
  completionLeafFields,
  type BoundProof,
  type CompletionNotice,
  type Crossing,
} from '@veil/core';
import { sha248 } from '@veil/crypto';
import { actorHashOf, appendToLog, leafAt } from '../../src/resolvers/log';
import { buildNotice } from '../../src/resolvers/completion';
import { handleProof } from '../../src/resolvers/proof';
import { normalizeRef, type BoundRequest } from '../../src/resolvers/schedule';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { getPartner, setFlag } from '../../src/state/partners';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { call, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const REF = normalizeRef('SUP-3');

const issue = (s: Site, key: string, days: number, blockedBy: string[], resolved = false, resolvedAt?: number): void => {
  s.platform.jira.issues.set(key, {
    key,
    summary: key,
    resolved,
    ...(resolvedAt === undefined ? {} : { resolvedAt }),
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

  const sendDate = async (days = 5): Promise<string> => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
    return snap.snapshotId;
  };
  const later = (ms: number): void => {
    sup.clock.now += ms;
    cust.clock.now += ms;
  };
  const resolveAt = (at: number | undefined): void => issue(sup, 'SUP-3', 2, ['SUP-2'], true, at);
  const timeline = async (s: Site, partner: string): Promise<Crossing[]> =>
    (await call(s, 'inspector.timeline', { partner, cursor: null })).items;
  const rows = async (s: Site, partner: string): Promise<Crossing[]> =>
    (await timeline(s, partner)).filter((c) => c.kind === 'completion');
  const leaves = async (): Promise<number> => (await sup.store.list(K.leafPrefix)).length;
  const asked = (): Promise<BoundRequest | undefined> => cust.store.get<BoundRequest>(K.boundReqOut(orgSup, REF));
  const sentBound = async () =>
    ((await call(sup, 'partner.list', {})).sentBounds ?? []).find((b) => b.partner === orgCust);
  const spent = async (s: Site, partner: string, scope: string): Promise<number> =>
    (await loadAccount(s.deps, partner, scope)).spentBits;
  return { sup, cust, orgSup, orgCust, sendDate, later, resolveAt, timeline, rows, leaves, asked, sentBound, spent };
}

/** A completion leaf appended by hand, on the UTC day of `resolvedAt`, and the notice the supplier would send for it. */
async function handmade(t: Awaited<ReturnType<typeof setup>>, resolvedAt: number): Promise<CompletionNotice> {
  const me = await siteIdentity(t.sup.deps);
  const leaf = await appendToLog(t.sup.deps, completionLeafFields(REF, resolvedAt, actorHashOf(me.salt, 'veil:test'), sha248));
  const notice = await buildNotice(t.sup.deps, t.orgCust, REF, leaf);
  await t.sup.store.set(K.sentHead(t.orgCust), notice.head); // what a real send records, so the next consistency proof starts here
  return notice;
}

describe('the supplier resolves the milestone it sent a date for', () => {
  it('writes one leaf, charges the notice to both accounts, sends it, and the customer holds the day', async () => {
    const t = await setup();
    await t.sendDate(5);
    const before = await t.leaves();
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 30, 12));

    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 1 });

    // Supplier: one leaf in its own log, about the milestone reference and the UTC day only.
    expect(await t.leaves()).toBe(before + 1);
    const leaf = await leafAt(t.sup.deps, before);
    expect(leaf).toMatchObject({
      type: 'issue.transitioned',
      subject: REF,
      sourceAt: Date.UTC(2026, 11, 18),
      sourceId: `completion:${REF}`,
    });
    expect(JSON.stringify(leaf)).not.toMatch(/SUP-|CUST-/);

    // Supplier: charged once, on the ticket account and on the relationship account (P-5, D-32); crossing in the Inspector.
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);
    expect(await t.spent(t.sup, t.orgCust, 'relationship')).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);
    const out = await t.rows(t.sup, t.orgCust);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'completion', costBits: COST_COMPLETION_BITS });
    expect(out[0]?.verifiedCompletion).toBeUndefined(); // only the receiving site holds a verified day

    // Customer: the same row, with the verified day, and it extended its pin of the supplier's log.
    const inn = await t.rows(t.cust, t.orgSup);
    expect(inn).toHaveLength(1);
    expect(inn[0]).toMatchObject({
      kind: 'completion',
      ref: out[0]?.ref,
      costBits: COST_COMPLETION_BITS,
      verifiedCompletion: { issueKey: ISSUE, milestoneRef: REF, day: '2026-12-18', seq: before, headSize: before + 1 },
    });
    expect((await getPartner(t.cust.deps, t.orgSup))?.pinnedHead?.size).toBe(before + 1);
    expect((await t.asked())?.completedBy).toMatchObject({ seq: before, headSize: before + 1 });

    // Customer: one note on its own linked issue, in the approved wording, naming the day.
    const notes = t.cust.platform.jira.comments.filter((c) => c.key === ISSUE);
    expect(notes).toHaveLength(2); // the date's note, then this one
    expect(notes[1]?.text).toContain("the supplier's log records");
    expect(notes[1]?.text).toContain('2026-12-18');
    expect(notes[1]?.text).not.toMatch(/proof|proved|proves/i);

    // Supplier's own screen: sent.
    expect((await t.sentBound())?.completion).toEqual({ day: '2026-12-18', state: 'sent' });
    expect(t.cust.logs.some((l) => l.includes('completion.rejected'))).toBe(false);
  });

  it('does it once: later checks write no leaf, send nothing and charge nothing', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 30));
    await onHeartbeat(t.sup.deps);
    const leaves = await t.leaves();
    const sent = t.sup.platform.http.sent.length;

    t.later(3 * HEARTBEAT_MS);
    t.sup.platform.jira.reads.length = 0;
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0 });
    expect(await t.leaves()).toBe(leaves);
    expect(t.sup.platform.http.sent).toHaveLength(sent);
    expect(t.sup.platform.jira.reads).toHaveLength(0); // a finished record is not read again
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);
    expect(await t.rows(t.cust, t.orgSup)).toHaveLength(1);
  });

  it('is found only by the daily check: nothing is read before a full cadence, and then as the app', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.resolveAt(Date.UTC(2026, 11, 17, 9, 30));
    t.later(HEARTBEAT_MS - 1);
    t.sup.platform.jira.reads.length = 0;
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0 });
    expect(t.sup.platform.jira.reads).toHaveLength(0);

    t.later(1);
    await onHeartbeat(t.sup.deps);
    expect(t.sup.platform.jira.reads.length).toBeGreaterThan(0);
    expect(t.sup.platform.jira.reads.every((r) => r.as === 'app')).toBe(true);
  });

  it('a milestone still open: no leaf, no notice, no charge', async () => {
    const t = await setup();
    await t.sendDate(5);
    const leaves = await t.leaves();
    t.later(HEARTBEAT_MS);
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0, checked: 1 });
    expect(await t.leaves()).toBe(leaves);
    expect(await t.rows(t.sup, t.orgCust)).toEqual([]);
    expect((await t.sentBound())?.completion).toBeUndefined();
  });

  it('a resolved milestone is not told to the supplier as "refresh due"', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));
    await onHeartbeat(t.sup.deps);
    expect(t.sup.platform.jira.comments).toHaveLength(0);
    expect((await t.sentBound())?.refreshDueSince).toBeUndefined();
  });

  it('a Jira with no resolution time is dated by the check itself', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(undefined);
    await onHeartbeat(t.sup.deps);
    expect((await t.rows(t.cust, t.orgSup))[0]?.verifiedCompletion?.day).toBe('2026-12-18');
  });

  it('a milestone that cannot be read right now is tried again at the next hourly run', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));
    const original = t.sup.platform.jira.getIssue.bind(t.sup.platform.jira);
    t.sup.platform.jira.getIssue = async () => {
      throw new Error('jira: issue read failed with status 503');
    };
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0 });
    expect(await t.rows(t.sup, t.orgCust)).toEqual([]);
    t.sup.platform.jira.getIssue = original;
    t.later(HOUR);
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 1 });
  });
});

describe('budget, window and delivery', () => {
  it('too little budget: the leaf is written once, nothing is sent, and the notice follows when the budget is raised', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.sup.platform.jira.admin = true;
    await call(t.sup, 'ledger.setBudget', { partner: t.orgCust, scope: `ticket:${ISSUE}`, budgetBits: COST_BOUND_BITS + COST_COMPLETION_BITS - 1 });
    const leaves = await t.leaves();
    const sent = t.sup.platform.http.sent.length;
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));

    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0 });
    expect(await t.leaves()).toBe(leaves + 1);
    expect(t.sup.platform.http.sent).toHaveLength(sent);
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS);
    expect((await t.sentBound())?.completion).toEqual({ day: '2026-12-18', state: 'waiting' });
    expect(await t.rows(t.cust, t.orgSup)).toEqual([]);

    await call(t.sup, 'ledger.setBudget', { partner: t.orgCust, scope: `ticket:${ISSUE}`, budgetBits: 16 });
    t.later(HEARTBEAT_MS);
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 1 });
    expect(await t.leaves()).toBe(leaves + 1); // the same leaf, not a second one
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);
    expect((await t.rows(t.cust, t.orgSup))[0]?.verifiedCompletion?.day).toBe('2026-12-18');
  });

  it('a day outside the window: the log records it, no notice is sent and nothing is charged', async () => {
    const t = await setup();
    await t.sendDate(5);
    const leaves = await t.leaves();
    t.later(COMPLETION_WINDOW_DAYS * DAY + HOUR);
    t.resolveAt(t.sup.clock.now - HOUR);
    const sent = t.sup.platform.http.sent.length;

    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 0 });
    expect(await t.leaves()).toBe(leaves + 1);
    expect(t.sup.platform.http.sent).toHaveLength(sent);
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS);
    expect((await t.sentBound())?.completion).toMatchObject({ state: 'late' });
    expect(await t.rows(t.sup, t.orgCust)).toEqual([]);
  });

  it('a customer that is down gets the notice later through the outbox; it is charged once', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));
    t.cust.down.value = true;
    await onHeartbeat(t.sup.deps);
    expect(await t.rows(t.cust, t.orgSup)).toEqual([]);
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);

    t.cust.down.value = false;
    t.later(HOUR);
    await onHeartbeat(t.sup.deps);
    expect(await t.rows(t.cust, t.orgSup)).toHaveLength(1);
    expect(await t.spent(t.sup, t.orgCust, `ticket:${ISSUE}`)).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS);
    expect(await t.rows(t.sup, t.orgCust)).toHaveLength(1);
  });

  it('a newer proof for the same milestone starts over: a later resolution is reported again', async () => {
    const t = await setup();
    t.sup.platform.jira.admin = true;
    await call(t.sup, 'ledger.setBudget', { partner: t.orgCust, scope: `ticket:${ISSUE}`, budgetBits: 40 }); // two dates, two completions
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));
    await onHeartbeat(t.sup.deps);

    seedPlan(t.sup); // reopened
    t.later(HOUR);
    await t.sendDate(5);
    expect((await t.sentBound())?.completion).toBeUndefined();
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 19, 10, 0));
    expect(await onHeartbeat(t.sup.deps)).toMatchObject({ completed: 1 });
    const days = (await t.rows(t.cust, t.orgSup)).map((c) => c.verifiedCompletion?.day);
    expect(days).toEqual(['2026-12-18', '2026-12-19']);
    expect((await t.asked())?.completedBy?.day).toBe(Date.UTC(2026, 11, 19));
  });
});

describe('what crosses', () => {
  it('is the leaf and its path against a head, and nothing else: no issue key, no task, no estimate', async () => {
    const t = await setup();
    await t.sendDate(5);
    const n = await handmade(t, t.sup.clock.now);
    expect(Object.keys(n).filter((k) => k !== 'consistency').sort()).toEqual(['head', 'id', 'inclusion', 'kind', 'leaf', 'milestoneRef']);
    const text = JSON.stringify(n);
    expect(text).not.toMatch(/SUP-|CUST-|tasks|edges|estimate|summary/);
    expect(n.milestoneRef).toBe(REF);
    expect(n.leaf.sourceAt).toBe(Date.UTC(2026, 11, 17));
  });

  it('writes no key, id or day to the logs', async () => {
    const t = await setup();
    await t.sendDate(5);
    t.later(HEARTBEAT_MS);
    t.resolveAt(Date.UTC(2026, 11, 18, 7, 0));
    await onHeartbeat(t.sup.deps);
    for (const line of [...t.sup.logs, ...t.cust.logs].filter((l) => /completion|heartbeat/.test(l))) {
      expect(line).not.toMatch(/SUP-[0-9]|CUST-[0-9]|2026-12-18|salt/);
    }
  });
});

describe('the customer drops what does not verify, and keeps nothing of it', () => {
  const nothingHeld = async (t: Awaited<ReturnType<typeof setup>>): Promise<void> => {
    expect(await t.rows(t.cust, t.orgSup)).toEqual([]);
    expect(t.cust.platform.jira.comments).toHaveLength(1); // the date's note only
    expect((await t.asked())?.completedBy).toBeUndefined();
  };

  it('accepts a genuine notice once; the same one again, or an older one, is a replay', async () => {
    const t = await setup();
    await t.sendDate(5);
    const n = await handmade(t, t.sup.clock.now);
    expect(await handleProof(t.cust.deps, t.orgSup, n)).toBe(true);
    expect(await handleProof(t.cust.deps, t.orgSup, n)).toBe(false);
    expect(await t.rows(t.cust, t.orgSup)).toHaveLength(1);
    expect(t.cust.platform.jira.comments).toHaveLength(2);
  });

  it('refuses a notice for a milestone nobody asked about, and from a flagged partner', async () => {
    const t = await setup();
    await t.sendDate(5);
    const n = await handmade(t, t.sup.clock.now);
    expect(await handleProof(t.cust.deps, t.orgSup, { ...n, milestoneRef: '12345' })).toBe(false);
    await setFlag(t.cust.deps, t.orgSup, 'test');
    expect(await handleProof(t.cust.deps, t.orgSup, n)).toBe(false);
    await nothingHeld(t);
  });

  it('refuses a request that was never answered: there is no plan day to measure from', async () => {
    const t = await setup();
    const n = await handmade(t, t.sup.clock.now);
    expect(await handleProof(t.cust.deps, t.orgSup, n)).toBe(false);
    expect(await t.rows(t.cust, t.orgSup)).toEqual([]);
  });

  it.each([
    ['another milestone in the leaf', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, subject: '999' } })],
    ['a changed digest', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, digest: '1' } })],
    ['a changed day', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, sourceAt: n.leaf.sourceAt + DAY } })],
    ['a time of day', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, sourceAt: n.leaf.sourceAt + 1 } })],
    ['another leaf type', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, type: 'issue.estimate' as const } })],
    ['a leaf position that is not the path', (n: CompletionNotice) => ({ ...n, leaf: { ...n.leaf, seq: n.leaf.seq + 1 } })],
    ['a path for another size', (n: CompletionNotice) => ({ ...n, inclusion: { ...n.inclusion, size: n.inclusion.size + 1 } })],
    ['a path that leads elsewhere', (n: CompletionNotice) => ({ ...n, inclusion: { ...n.inclusion, path: n.inclusion.path.map(() => '1') } })],
    ['an unsigned head', (n: CompletionNotice) => ({ ...n, head: { ...n.head, sig: '0'.repeat(128) } })],
    ['a head of another log', (n: CompletionNotice) => ({ ...n, head: { ...n.head, org: 'f'.repeat(32) } })],
    ['a notice that is not a notice', () => ({ kind: 'completion' })],
    ['no leaf', (n: CompletionNotice) => ({ ...n, leaf: undefined })],
  ])('drops %s', async (_name, tamper) => {
    const t = await setup();
    await t.sendDate(5);
    const n = await handmade(t, t.sup.clock.now);
    expect(await handleProof(t.cust.deps, t.orgSup, tamper(n))).toBe(false);
    await nothingHeld(t);
  });

  it('drops a day before the plan, a day past the window and a day later than the head that holds it', async () => {
    const t = await setup();
    await t.sendDate(5);
    const planDay = Date.UTC(2026, 11, 17);
    for (const at of [planDay - DAY, planDay + COMPLETION_WINDOW_DAYS * DAY, planDay + 5 * DAY]) {
      const n = await handmade(t, at);
      expect(await handleProof(t.cust.deps, t.orgSup, n), String(at)).toBe(false);
    }
    await nothingHeld(t);
    expect(t.cust.logs.filter((l) => l.includes('completion.rejected'))).toHaveLength(3);
    // The partner was not flagged for it: a wrong date is not a fork.
    expect(await t.cust.store.get(K.flag(t.orgSup))).toBeUndefined();
  });
});
