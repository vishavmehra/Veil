// A completion notice the customer's own check refuses is a row in the customer's own Inspector (owner decision 2026-12-18, after
// item 83 did the same for a verified date). Before this, a refusal was a function log line only. The row is local to the
// customer: the supplier is told nothing (SEC-08), and nothing is stored, noted or charged (the receiver of a notice is never
// charged, and no ledger entry is written). Every reason the handler can give is in the closed list `CompletionNoticeRejection`;
// the table below is typed by it, so a new reason cannot be added to the list without a case here or a line in `Unreachable`.
// Two fake sites on the in-memory fakes; the notices are the supplier's real ones, changed by hand where a case needs it.
import { describe, expect, it } from 'vitest';
import {
  COMPLETION_WINDOW_DAYS,
  COST_BOUND_BITS,
  COST_COMPLETION_BITS,
  HEARTBEAT_MS,
  completionDigestText,
  completionLeafFields,
  type BoundProof,
  type CompletionNotice,
  type CompletionNoticeRejection,
  type Crossing,
  type Leaf,
} from '@veil/core';
import { sha248 } from '@veil/crypto';
import { buildNotice, handleCompletion } from '../../src/resolvers/completion';
import { actorHashOf, appendToLog } from '../../src/resolvers/log';
import { handleProof } from '../../src/resolvers/proof';
import { normalizeRef, type BoundRequest } from '../../src/resolvers/schedule';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadAccount, loadAccounts } from '../../src/state/ledger';
import { getPartner, putPartner, setFlag } from '../../src/state/partners';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { call, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';
const SCOPE = `ticket:${ISSUE}`;
const DAY = 86_400_000;
const REF = normalizeRef('SUP-3');
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const FOREIGN = 'f'.repeat(32); // an org id that is neither of the two sites
const PLAN_DAY = Date.UTC(2026, 11, 17); // the day of the plan the customer was shown (the harness clock starts on it)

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

/** One supplier, one customer. `answered`: the supplier has sent its date, so the customer holds a plan day to count from. */
async function setup(answered: boolean) {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  issue(sup, 'SUP-3', 2, ['SUP-2']);
  issue(sup, 'SUP-2', 3, ['SUP-1']);
  issue(sup, 'SUP-1', 9, [], true);
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  if (answered) {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, 5, inclusion.seq),
    });
  }
  /** A leaf appended by hand to the supplier's log, and the notice the supplier would send for it. */
  const noticeFor = async (fields: Omit<Leaf, 'seq' | 'salt'>): Promise<CompletionNotice> => {
    const leaf = await appendToLog(sup.deps, fields);
    const notice = await buildNotice(sup.deps, orgCust, REF, leaf);
    await sup.store.set(K.sentHead(orgCust), notice.head); // what a real send records, so the next consistency proof starts here
    return notice;
  };
  const actor = async (): Promise<string> => actorHashOf((await siteIdentity(sup.deps)).salt, 'veil:test');
  /** The notice for a completion on the UTC day of `resolvedAt`. */
  const notice = async (resolvedAt = sup.clock.now): Promise<CompletionNotice> =>
    noticeFor(completionLeafFields(REF, resolvedAt, await actor(), sha248));
  const give = (body: unknown): Promise<boolean> => handleProof(cust.deps, orgSup, body);
  const pin = async (head: Partial<CompletionNotice['head']>): Promise<void> => {
    const partner = await getPartner(cust.deps, orgSup);
    if (partner?.pinnedHead === undefined) throw new Error('the customer pins nothing of the supplier yet');
    await putPartner(cust.deps, { ...partner, pinnedHead: { ...partner.pinnedHead, ...head } });
  };
  return { sup, cust, orgSup, orgCust, answered, noticeFor, actor, notice, give, pin };
}
type Fixture = Awaited<ReturnType<typeof setup>>;

/** A reason no sequence of calls to the handler can reach: another check always comes first, or the input rules it out. */
type Unreachable =
  | 'head-unknown-partner' // `acceptPartnerHead` reads the partner a moment after the handler did; only a delete in between could do it
  | 'head-flagged' // the handler tests the flag a moment before; only a flag set in between could do it
  | 'untrusted-head' // the head the event is checked against is the pin itself, which is trusted by construction
  | 'bad-head' // the pin passed `checkHead`, which refuses a root that is not a canonical field element
  | 'unknown-partner' // the same two reads, one line after both passed
  | 'flagged'
  | 'no-pin'; // the head was pinned (or already held) the line before
type Reachable = Exclude<CompletionNoticeRejection, Unreachable>;

interface Case {
  run: (f: Fixture) => Promise<void>;
  /** The customer has no answered request: there is no plan day. */
  unanswered?: true;
  /** How many notices the customer accepts before the refusal comes. */
  held?: number;
}

/** A case that hands the customer a changed copy of the supplier's real notice. */
const changed = (change: (n: CompletionNotice) => unknown): Case => ({
  run: async (f) => {
    await f.give(change(await f.notice()));
  },
});
/** A case that hands the customer a notice for a completion on `at`. */
const on = (at: number): Case => ({
  run: async (f) => {
    await f.give(await f.notice(at));
  },
});

const CASES: Record<Reachable, Case> = {
  malformed: { run: async (f) => void (await f.give({ kind: 'completion' })) },
  'partner-flagged': {
    run: async (f) => {
      const n = await f.notice();
      await setFlag(f.cust.deps, f.orgSup, 'rollback');
      await f.give(n);
    },
  },
  'not-answered': { unanswered: true, run: async (f) => void (await f.give(await f.notice())) },
  'already-held': {
    held: 1,
    run: async (f) => {
      const n = await f.notice();
      expect(await f.give(n)).toBe(true);
      await f.give(n); // the same notice again is a replay
    },
  },
  'wrong-log': changed((n) => ({ ...n, head: { ...n.head, org: FOREIGN } })),
  'bad-head-time': changed((n) => ({ ...n, head: { ...n.head, at: 'not a time' } })),
  'head-bad-signature': changed((n) => ({ ...n, head: { ...n.head, sig: '0'.repeat(128) } })),
  'head-root-mismatch': {
    run: async (f) => {
      const n = await f.notice();
      await f.pin({ size: n.head.size, root: '123' }); // the customer already pins a different root for the same size
      await f.give(n);
    },
  },
  'head-rollback': {
    run: async (f) => {
      const n = await f.notice();
      await f.pin({ size: n.head.size + 5 });
      await f.give(n);
    },
  },
  'head-missing-proof': changed((n) => ({ ...n, consistency: undefined })), // a bigger head, without the path that links it to the pin
  'head-inconsistent': {
    run: async (f) => {
      const n = await f.notice();
      await f.pin({ org: FOREIGN });
      await f.give(n);
    },
  },
  'inclusion-mismatch': changed((n) => ({ ...n, inclusion: { ...n.inclusion, size: n.inclusion.size + 1 } })),
  'bad-leaf': changed((n) => ({ ...n, leaf: { ...n.leaf, digest: '9'.repeat(78) } })), // a decimal, but not a field element
  'leaf-not-in-log': changed((n) => ({ ...n, leaf: { ...n.leaf, subject: '999' } })),
  'wrong-leaf': {
    run: async (f) => {
      // A real leaf of the supplier's log, in the head, but the completion of another milestone.
      const leaf = await appendToLog(f.sup.deps, completionLeafFields('999', f.sup.clock.now, await f.actor(), sha248));
      const n = await buildNotice(f.sup.deps, f.orgCust, REF, leaf);
      await f.give(n);
    },
  },
  'not-a-day': {
    run: async (f) => {
      const day = completionLeafFields(REF, f.sup.clock.now, await f.actor(), sha248);
      const at = day.sourceAt + 1; // a time of day, with a digest that names it, so it is the day and not the digest that is wrong
      await f.give(await f.noticeFor({ ...day, sourceAt: at, digest: sha248(completionDigestText(REF, at)).toString() }));
    },
  },
  'before-plan': on(PLAN_DAY - DAY),
  'outside-window': on(PLAN_DAY + COMPLETION_WINDOW_DAYS * DAY),
  'after-head': on(PLAN_DAY + 5 * DAY), // a day later than the head that holds it
};

const timeline = async (cust: Site, orgSup: string): Promise<Crossing[]> => {
  const out: Crossing[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: Crossing[]; next: string | null } = await call(cust, 'inspector.timeline', { partner: orgSup, cursor });
    out.push(...page.items);
    cursor = page.next;
  } while (cursor !== null);
  return out;
};

/** Exactly one local row for this reason, and nothing else came of the notice except `held` ones the case accepted first. */
async function expectRow(f: Fixture, reason: CompletionNoticeRejection, held: number): Promise<Crossing> {
  const { cust, orgSup } = f;
  const all = await timeline(cust, orgSup);
  const rows = all.filter((c) => c.kind === 'completion-rejected');
  expect(rows.map((r) => r.rejectedCompletion)).toEqual([reason]);
  const row = rows[0] as Crossing;
  expect(row.costBits).toBe(0);
  expect(row.ref).toMatch(ULID);
  expect(Object.keys(row).sort()).toEqual(['at', 'costBits', 'kind', 'n', 'ref', 'rejectedCompletion']); // an id, a code, a cost: no value from the sender
  expect(cust.logs).toContain(JSON.stringify({ event: 'completion.rejected', partner: orgSup, reason })); // the log line stays
  expect(all.filter((c) => c.kind === 'completion')).toHaveLength(held);
  expect(cust.platform.jira.comments).toHaveLength((f.answered ? 1 : 0) + held); // the date's note, then one per accepted notice
  const asked = await cust.store.get<BoundRequest>(K.boundReqOut(orgSup, REF));
  expect(asked?.completedBy === undefined).toBe(held === 0);
  expect((await loadAccount(cust.deps, orgSup, SCOPE)).spentBits).toBe(0); // the receiver is never charged
  const accounts = await loadAccounts(cust.deps, orgSup, SCOPE);
  expect([...accounts.ticket.entries, ...accounts.relationship.entries]).toEqual([]); // and no entry is written either
  return row;
}

describe('the customer lists a completion notice its own check refused, for every reason there is', () => {
  for (const reason of Object.keys(CASES) as Reachable[]) {
    it(reason, async () => {
      const c = CASES[reason];
      const f = await setup(c.unanswered === undefined);
      await c.run(f);
      await expectRow(f, reason, c.held ?? 0);
    });
  }
});

describe('what the row is, and what it is not', () => {
  it('the supplier is told nothing, keeps its own row and charge, and the customer lists the same notice id', async () => {
    const f = await setup(true);
    // The customer's real inbound handler refuses a notice from a partner whose checks are paused; the supplier's own send is the
    // genuine one, from the daily check, through its outbox, and it gets the answer every accepted envelope gets.
    await setFlag(f.cust.deps, f.orgSup, 'history-rewritten');
    f.sup.clock.now += HEARTBEAT_MS;
    f.cust.clock.now += HEARTBEAT_MS;
    issue(f.sup, 'SUP-3', 2, ['SUP-2'], true, f.sup.clock.now - 1000);
    expect(await onHeartbeat(f.sup.deps)).toMatchObject({ completed: 1 });

    const mine = await timeline(f.sup, f.orgCust);
    expect(mine.map((c) => c.kind)).not.toContain('completion-rejected');
    expect(mine.map((c) => c.kind)).not.toContain('undelivered'); // the send was taken: a 2xx, nothing about the refusal
    const sent = mine.find((c) => c.kind === 'completion');
    expect(sent).toMatchObject({ costBits: COST_COMPLETION_BITS });
    expect(f.sup.logs.some((l) => l.includes('completion.rejected'))).toBe(false);
    expect((await loadAccount(f.sup.deps, f.orgCust, SCOPE)).spentBits).toBe(COST_BOUND_BITS + COST_COMPLETION_BITS); // charged, as before

    const theirs = await expectRow(f, 'partner-flagged', 0);
    expect(theirs.ref).toBe(sent?.ref); // the same id on both sides: an auditor can match the two Inspectors
    expect((await timeline(f.cust, f.orgSup)).some((c) => c.verifiedCompletion !== undefined)).toBe(false);
  });

  it('a body that cannot be read at all gets a local id, not one taken from it', async () => {
    const f = await setup(true);
    await f.give({ kind: 'completion', id: '../../other' });
    const row = await expectRow(f, 'malformed', 0);
    expect(row.ref).not.toBe('../../other');
  });

  it('a second refusal is a second row, numbered after the first; an accepted notice is still a completion row', async () => {
    const f = await setup(true);
    await f.give({ kind: 'completion' });
    const n = await f.notice();
    await f.give({ ...n, leaf: { ...n.leaf, subject: '999' } });
    expect(await handleCompletion(f.cust.deps, f.orgSup, n)).toBe(true);
    const rows = await timeline(f.cust, f.orgSup);
    expect(rows.map((c) => c.n)).toEqual(rows.map((_, i) => i));
    const mine = rows.filter((c) => c.kind === 'completion-rejected' || c.kind === 'completion'); // the pairing, the request and the date wrote others
    expect(mine.map((c) => (c.kind === 'completion-rejected' ? c.rejectedCompletion : c.kind))).toEqual(['malformed', 'leaf-not-in-log', 'completion']);
  });

  it('a sender this site is not paired with leaves no row anywhere (the inbound handler never lets one this far)', async () => {
    const f = await setup(true);
    expect(await handleCompletion(f.cust.deps, FOREIGN, await f.notice())).toBe(false);
    expect(await f.cust.store.list(K.crossingPrefix(FOREIGN))).toEqual([]);
    expect((await timeline(f.cust, f.orgSup)).filter((c) => c.kind === 'completion-rejected')).toEqual([]);
  });
});
