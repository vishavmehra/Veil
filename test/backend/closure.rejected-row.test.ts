// A closing notice the asker's own check refuses is a row in the asker's own Inspector (owner decision 2026-12-18, after item 83
// did the same for a verified date). Before this, `receiveClosure` refused in silence. The row is local to the asker: the data
// owner is told nothing (SEC-08), no closing record is written, and nothing is charged (the receiver of a notice is never charged,
// and no ledger entry is written). Every reason the handler can give is in the closed list `ClosureNoticeRejection`; the table below
// is typed by it, so a new reason cannot be added to the list without a case here or a line in `Unreachable`.
// Two fake sites on the in-memory fakes. Site `a` owns the data and closes the exchange; site `b` asked and checks the notice.
import { describe, expect, it } from 'vitest';
import type { ClosureNotice, ClosureNoticeRejection, Crossing, Leaf } from '@veil/core';
import { receiveClosure } from '../../src/resolvers/closure';
import { consistencyFor } from '../../src/resolvers/log';
import { handleProof } from '../../src/resolvers/proof';
import { K } from '../../src/state/keys';
import { loadAccount, loadAccounts } from '../../src/state/ledger';
import { getPartner, putPartner, setFlag } from '../../src/state/partners';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, type Site } from './harness';

const HASH = 'a'.repeat(64);
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const FOREIGN = 'f'.repeat(32); // an org id that is neither of the two sites

/**
 * The owner closes while the asker's inbound is down, so the asker has no closing record yet and the owner's real notice can be
 * handed over by hand, changed or not. Two answered probes give the chain something to end at.
 */
async function setup() {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA, orgB } = await pair(a, b);
  const first = await ask(b, orgA, PUBLIC_PROBE);
  await call(a, 'gate.recordAnswer', { probeId: first, value: 2, tick: 0, fileHash: HASH });
  const second = await ask(b, orgA, SECRET_PROBE);
  await call(a, 'gate.recordAnswer', { probeId: second, value: true, tick: 0, fileHash: HASH });
  b.down.value = true;
  await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
  b.down.value = false;
  const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
  if (doc.closed === undefined) throw new Error('closing record missing');
  const pinned = (await getPartner(b.deps, orgA))?.pinnedHead;
  if (pinned === undefined) throw new Error('no pin');
  const notice: ClosureNotice = {
    kind: 'transcript.closed',
    v: 1,
    scope: SCOPE,
    count: doc.count,
    finalHash: doc.finalHash,
    leaf: doc.closed.leaf,
    inclusion: doc.closed.inclusion,
    head: doc.closed.head,
    ...(pinned.size < doc.closed.head.size ? { consistency: await consistencyFor(a.deps, pinned.size, doc.closed.head.size) } : {}),
  };
  const give = (body: unknown): Promise<boolean> => receiveClosure(b.deps, orgA, body);
  const pin = async (head: Partial<ClosureNotice['head']>): Promise<void> => {
    const partner = await getPartner(b.deps, orgA);
    if (partner?.pinnedHead === undefined) throw new Error('the asker pins nothing of the owner yet');
    await putPartner(b.deps, { ...partner, pinnedHead: { ...partner.pinnedHead, ...head } });
  };
  return { a, b, orgA, orgB, notice, give, pin };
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
type Reachable = Exclude<ClosureNoticeRejection, Unreachable>;

interface Case {
  run: (f: Fixture) => Promise<void>;
  /** What the row's reference is: the ticket the notice names when it passed the format check, else a local id. */
  ref: string | 'local';
}

/** A case that hands the asker a changed copy of the owner's real notice. */
const changed = (change: (n: ClosureNotice) => unknown): Case => ({
  ref: SCOPE,
  run: async (f) => void (await f.give(change(f.notice))),
});

const CASES: Record<Reachable, Case> = {
  malformed: { ref: 'local', run: async (f) => void (await f.give({ kind: 'transcript.closed' })) },
  // Reached by a direct call only: the inbound handler refuses a sender that is not active before any handler runs.
  'partner-not-active': {
    ref: SCOPE,
    run: async (f) => {
      const partner = await getPartner(f.b.deps, f.orgA);
      if (partner === undefined) throw new Error('not paired');
      await putPartner(f.b.deps, { ...partner, state: 'suspended' });
      await f.give(f.notice);
    },
  },
  'partner-flagged': {
    ref: SCOPE,
    run: async (f) => {
      await setFlag(f.b.deps, f.orgA, 'history-rewritten');
      await f.give(f.notice);
    },
  },
  'not-an-exchange': {
    ref: 'ticket:ACME-77', // a ticket scope that passed the format check is shown; this site just never asked on it
    run: async (f) => void (await f.give({ ...f.notice, scope: 'ticket:ACME-77' })),
  },
  'head-bad-signature': changed((n) => ({ ...n, head: { ...n.head, sig: '0'.repeat(128) } })),
  'head-root-mismatch': {
    ref: SCOPE,
    run: async (f) => {
      await f.pin({ size: f.notice.head.size, root: '123' }); // the asker already pins a different root for the same size
      await f.give(f.notice);
    },
  },
  'head-rollback': {
    ref: SCOPE,
    run: async (f) => {
      await f.pin({ size: f.notice.head.size + 5 });
      await f.give(f.notice);
    },
  },
  'head-missing-proof': changed((n) => ({ ...n, consistency: undefined })), // a bigger head, without the path that links it to the pin
  'head-inconsistent': changed((n) => ({ ...n, head: { ...n.head, org: FOREIGN } })), // a head of some other log
  'inclusion-mismatch': changed((n) => ({ ...n, inclusion: { ...n.inclusion, seq: n.inclusion.seq + 1 } })),
  'bad-leaf': changed((n) => ({ ...n, leaf: { ...n.leaf, digest: '9'.repeat(78) } })), // a decimal, but not a field element
  'leaf-not-in-log': changed((n) => ({ ...n, leaf: { ...n.leaf, subject: 'ticket:ACME-1' } })),
  'wrong-closing-record': changed((n) => ({ ...n, count: n.count + 1 })), // the facts name another ending than the leaf does
};

const timeline = async (b: Site, orgA: string): Promise<Crossing[]> => {
  const out: Crossing[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: Crossing[]; next: string | null } = await call(b, 'inspector.timeline', { partner: orgA, cursor });
    out.push(...page.items);
    cursor = page.next;
  } while (cursor !== null);
  return out;
};

const closingLeaves = async (s: Site): Promise<number> =>
  (await s.store.list<{ leaf: Leaf }>(K.leafPrefix)).filter((r) => r.value.leaf.type === 'transcript.closed').length;

/** Exactly one local row for this reason, and no closing record, closed row, charge or ledger entry came of the notice. */
async function expectRow(f: Fixture, reason: ClosureNoticeRejection, ref: string | 'local'): Promise<Crossing> {
  const { a, b, orgA, orgB } = f;
  const all = await timeline(b, orgA);
  const rows = all.filter((c) => c.kind === 'closure-rejected');
  expect(rows.map((r) => r.rejectedClosure)).toEqual([reason]);
  const row = rows[0] as Crossing;
  expect(row.costBits).toBe(0);
  if (ref === 'local') expect(row.ref).toMatch(ULID);
  else expect(row.ref).toBe(ref);
  expect(Object.keys(row).sort()).toEqual(['at', 'costBits', 'kind', 'n', 'ref', 'rejectedClosure']); // an id or a ticket, a code, a cost: nothing else from the sender
  expect(b.logs).toContain(JSON.stringify({ event: 'closure.rejected', partner: orgA, reason })); // there was no line before; now there is one
  expect(all.filter((c) => c.kind === 'closed')).toEqual([]); // nothing crossed that this site accepted
  expect(await closingLeaves(b)).toBe(0); // and no closing record was written to its own log
  for (const scope of [SCOPE, 'relationship']) {
    expect((await loadAccount(b.deps, orgA, scope)).spentBits).toBe(0); // the receiver is never charged
  }
  const accounts = await loadAccounts(b.deps, orgA, SCOPE);
  expect([...accounts.ticket.entries, ...accounts.relationship.entries]).toEqual([]); // and no entry is written either
  // The owner is told nothing: it has its own closing row and leaf and no row about this one.
  expect((await timeline(a, orgB)).map((c) => c.kind)).not.toContain('closure-rejected');
  expect(a.logs.some((l) => l.includes('closure.rejected'))).toBe(false);
  return row;
}

describe('the asker lists a closing notice its own check refused, for every reason there is', () => {
  for (const reason of Object.keys(CASES) as Reachable[]) {
    it(reason, async () => {
      const f = await setup();
      await CASES[reason].run(f);
      await expectRow(f, reason, CASES[reason].ref);
    });
  }
});

describe('what the row is, and what it is not', () => {
  it('the owner is told nothing: its close is taken, it keeps its own row, and the asker lists the ticket it named', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const probe = await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: probe, value: 2, tick: 0, fileHash: HASH });
    await setFlag(b.deps, orgA, 'history-rewritten'); // the asker's checks on this partner are paused
    // The owner closes through its own outbox; the asker's real inbound handler refuses the notice and still answers 200.
    expect(await call(a, 'inspector.close', { partner: orgB, scope: SCOPE })).toMatchObject({ ok: true });

    const mine = await timeline(a, orgB);
    expect(mine.map((c) => c.kind)).not.toContain('closure-rejected');
    expect(mine.map((c) => c.kind)).not.toContain('undelivered'); // the send was taken: nothing about the refusal came back
    expect(mine.filter((c) => c.kind === 'closed')).toHaveLength(1);
    expect(a.logs.some((l) => l.includes('closure.rejected'))).toBe(false);

    const rows = (await timeline(b, orgA)).filter((c) => c.kind === 'closure-rejected');
    expect(rows.map((r) => [r.rejectedClosure, r.ref])).toEqual([['partner-flagged', SCOPE]]);
  });

  it('the notice arrives the way it does on the wire, inside a proof envelope: the same row', async () => {
    const f = await setup();
    expect(await handleProof(f.b.deps, f.orgA, { ...f.notice, count: f.notice.count + 1 })).toBe(false);
    await expectRow(f, 'wrong-closing-record', SCOPE);
  });

  it('a ticket that is not a ticket scope is not shown: it gets a local id', async () => {
    const f = await setup();
    for (const scope of ['relationship', '../../other', 'ticket:ACME-12 <script>']) {
      expect(await f.give({ ...f.notice, scope })).toBe(false);
    }
    const rows = (await timeline(f.b, f.orgA)).filter((c) => c.kind === 'closure-rejected');
    expect(rows.map((r) => r.rejectedClosure)).toEqual(['malformed', 'malformed', 'malformed']);
    for (const r of rows) expect(r.ref).toMatch(ULID);
    expect(new Set(rows.map((r) => r.ref)).size).toBe(3);
  });

  it('a second refusal is a second row, numbered after the first; the genuine notice is still taken, as a closed row', async () => {
    const f = await setup();
    await f.give({ kind: 'transcript.closed' });
    await f.give({ ...f.notice, count: f.notice.count + 1 });
    expect(await f.give(f.notice)).toBe(true);
    const rows = await timeline(f.b, f.orgA);
    expect(rows.map((c) => c.n)).toEqual(rows.map((_, i) => i));
    const mine = rows.filter((c) => c.kind === 'closure-rejected' || c.kind === 'closed'); // the pairing and the questions wrote others
    expect(mine.map((c) => (c.kind === 'closure-rejected' ? c.rejectedClosure : c.kind))).toEqual(['malformed', 'wrong-closing-record', 'closed']);
    expect(await closingLeaves(f.b)).toBe(1);
  });

  it('a sender this site is not paired with leaves no row anywhere (the inbound handler never lets one this far)', async () => {
    const f = await setup();
    expect(await receiveClosure(f.b.deps, FOREIGN, f.notice)).toBe(false);
    expect(await f.b.store.list(K.crossingPrefix(FOREIGN))).toEqual([]);
    expect((await timeline(f.b, f.orgA)).filter((c) => c.kind === 'closure-rejected')).toEqual([]);
  });
});
