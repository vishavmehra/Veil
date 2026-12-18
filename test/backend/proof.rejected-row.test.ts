// A verified date the customer's own check refuses is a row in the customer's own Inspector (owner decision 2026-12-18 on
// D-138, B-52, B-54). Before this, a rejection was a function log line only. The row is local to the customer: the supplier
// is told nothing (SEC-08, AT-12), and nothing is stored, noted or charged (the receiver of a date is never charged).
// Every reason the handler can give is in the closed list `ProofRejection`; the two tables below are typed by it, so a new
// reason cannot be added to the list without a test here. Three sites on the in-memory fakes; the Groth16 check is the
// harness's fake, so the proofs are real in everything but the final pairing check.
import { describe, expect, it } from 'vitest';
import { HEAD_MAX_AGE_MS, HEARTBEAT_MS, type BoundProof, type Crossing, type ProofRejection } from '@veil/core';
import { handleProof, type WireBoundProof } from '../../src/resolvers/proof';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadAccount, loadAccounts } from '../../src/state/ledger';
import { getPartner, putPartner, setFlag } from '../../src/state/partners';
import { readSealedBody } from '../../src/transport/body';
import { flush } from '../../src/transport/outbox';
import { call, connect, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const FOREIGN = 'f'.repeat(32); // an org id that is neither of the two sites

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

const issue = (s: Site, key: string, days: number | null, blockedBy: string[]): void => {
  s.platform.jira.issues.set(key, {
    key,
    summary: key,
    resolved: false,
    remainingSeconds: days === null ? null : days * 8 * 3600,
    blockedBy,
    blocks: [],
  });
};

/** What S sent C so far, opened with C's own key: each body a tester holding C's secret could read. */
async function sentTo(from: Site, to: Site): Promise<WireBoundProof[]> {
  const me = await siteIdentity(to.deps);
  return from.platform.http.sent
    .filter((r) => r.url === to.url && r.body !== undefined)
    .map((r) => JSON.parse(r.body as string) as { type: string; body: string })
    .filter((env) => env.type === 'proof')
    .map((env) => (readSealedBody(env, me) as { proof: WireBoundProof }).proof);
}

/**
 * One supplier, one customer. The customer is unreachable while the supplier sends, so the supplier's real body is only
 * captured, never delivered: each case then hands a changed copy (or the same one) to the customer's handler directly,
 * and the customer holds no row of any kind to begin with.
 */
async function oneHop() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  issue(sup, 'SUP-3', 2, []);
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  cust.down.value = true;
  const send = async (days: number): Promise<void> => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
  };
  await send(3);
  const wire = (await sentTo(sup, cust))[0];
  if (wire === undefined) throw new Error('the supplier sent nothing');
  const give = (body: unknown): Promise<boolean> => handleProof(cust.deps, orgSup, body);
  const ref = wire.publicSignals[1] as string;
  const pin = async (head: Partial<WireBoundProof['head']>): Promise<void> => {
    const partner = await getPartner(cust.deps, orgSup);
    if (partner === undefined) throw new Error('not paired');
    await putPartner(cust.deps, { ...partner, pinnedHead: { ...wire.head, ...head } });
  };
  return { sup, cust, orgSup, orgCust, wire, ref, give, send, pin };
}
type OneHop = Awaited<ReturnType<typeof oneHop>>;

/** C asks S, S waits on T for one task and forwards T's date inside its own (the fixture of `upstream.test.ts`). */
async function twoHop() {
  const t = makeSite('sub');
  const s = makeSite('sup');
  const c = makeSite('cust');
  const { orgA: orgT, orgB: orgS } = await pair(t, s);
  const { orgA: orgSup, orgB: orgCust } = await pair(s, c);
  connect(t, s, c);
  for (const x of [t, s, c]) x.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  issue(t, 'TSUB-9', 3, ['TSUB-8']);
  issue(t, 'TSUB-8', 4, []);
  issue(s, 'SUP-3', 2, ['SUP-2']);
  issue(s, 'SUP-2', null, []);
  const prove = async (from: Site, to: string, milestone: string, days: number): Promise<void> => {
    const snap = await call(from, 'schedule.snapshot', { milestone });
    const { inclusion } = await call(from, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await from.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    await call(from, 'schedule.submit', {
      partner: to,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, days, inclusion.seq),
    });
  };
  await call(s, 'schedule.request', { partner: orgT, issueKey: 'SUP-2', milestoneRef: 'TSUB-9' });
  await prove(t, orgS, 'TSUB-9', 7); // T: 4 + 3 days
  await call(c, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  const later = (ms: number): void => void [t, s, c].forEach((x) => (x.clock.now += ms));
  c.down.value = true;
  const send = async (): Promise<WireBoundProof> => {
    await prove(s, orgCust, 'SUP-3', 10); // 3 (T's 7 replaces the guess) + 2... the plan fits within 10
    const body = (await sentTo(s, c))[0];
    if (body?.upstream === undefined) throw new Error('S sent no two-hop body');
    return body;
  };
  return { t, s, c, orgSup, later, send, give: (b: unknown): Promise<boolean> => handleProof(c.deps, orgSup, b) };
}
type TwoHop = Awaited<ReturnType<typeof twoHop>>;

/** A reason no sequence of calls to the handler can reach: another check always comes first, or the input rules it out. */
type Unreachable =
  | 'head-unknown-partner' // the handler read the partner a moment before; only a delete in between could do it
  | 'head-flagged' // the handler tests the flag a moment before; only a flag set in between could do it
  | 'wrong-milestone' // the reference it is compared with is the proof's own signal
  | 'upstream-wrong-milestone' // a forwarded date answers no question of this site: there is no reference to compare
  | 'upstream-snapshot-older-than-request' // the forwarded date has no request of this site: the comparison time is 0
  | 'upstream-no-verification-key'; // the sender's own proof is checked with the same key first, and would fail first
type Upstream = Extract<ProofRejection, `upstream-${string}`>;
type Hop1 = Exclude<ProofRejection, Unreachable | Upstream>;
type Hop2 = Exclude<Upstream, Unreachable>;

/** A case that hands the customer a changed copy of the supplier's real body. */
const changed = (change: (w: WireBoundProof) => unknown) => async (f: OneHop): Promise<void> => {
  await f.give(change(f.wire));
};
const signal = (w: WireBoundProof, at: number, to: string): string[] => w.publicSignals.map((x, i) => (i === at ? to : x));

/** First hop. How many dates the customer already holds when the refusal comes is in `HELD_FIRST`. */
const ONE: Record<Hop1, (f: OneHop) => Promise<void>> = {
  malformed: changed(() => ({ nonsense: true })),
  'partner-flagged': async (f) => {
    await setFlag(f.cust.deps, f.orgSup, 'rollback');
    await f.give(f.wire);
  },
  'not-requested': async (f) => {
    await f.cust.store.delete(K.boundReqOut(f.orgSup, f.ref));
    await f.give(f.wire);
  },
  'already-answered': async (f) => {
    expect(await f.give(f.wire)).toBe(true);
    await f.give(f.wire); // the same plan again is a replay
  },
  'too-soon': async (f) => {
    // The real path: the customer is reachable again, and the supplier's queue delivers the first date and, a second
    // later by the sites' clocks, a strictly newer one. The customer accepts the first and holds the second back.
    f.cust.down.value = false;
    f.sup.clock.now += 1000;
    f.cust.clock.now += 1000;
    await f.send(5);
    await flush(f.sup.deps, f.orgCust, { force: true });
  },
  'wrong-log': changed((w) => ({ ...w, head: { ...w.head, org: FOREIGN } })),
  'head-bad-signature': changed((w) => ({ ...w, head: { ...w.head, size: w.head.size + 1 } })), // the signature covers the size
  'head-root-mismatch': async (f) => {
    await f.pin({ root: '123' }); // the customer already pins a different root for the same size
    await f.give(f.wire);
  },
  'head-rollback': async (f) => {
    await f.pin({ size: f.wire.head.size + 5 });
    await f.give(f.wire);
  },
  'head-missing-proof': async (f) => {
    await f.pin({ size: 0 }); // a smaller pin, and the body arrives without the path that would link it
    await f.give({ ...f.wire, consistency: undefined });
  },
  'head-inconsistent': async (f) => {
    await f.pin({ org: FOREIGN });
    await f.give(f.wire);
  },
  'inclusion-mismatch': changed((w) => ({ ...w, snapshotLeaf: { ...w.snapshotLeaf, size: w.snapshotLeaf.size + 1 } })),
  'leaf-not-in-log': changed((w) => ({ ...w, leaf: { ...w.leaf, subject: 'another-snapshot' } })),
  'leaf-is-not-the-commitment': changed((w) => ({ ...w, commitment: '1' })),
  'commitment-mismatch': changed((w) => ({ ...w, publicSignals: signal(w, 0, '1') })),
  'snapshot-older-than-request': async (f) => {
    f.cust.clock.now += 60_000;
    await call(f.cust, 'schedule.request', { partner: f.orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' }); // asked after the plan
    await f.give(f.wire);
  },
  'snapshot-too-old': async (f) => {
    f.cust.clock.now += HEAD_MAX_AGE_MS + 1;
    await f.give(f.wire);
  },
  'bound-not-on-ladder': changed((w) => ({ ...w, boundDays: 6, publicSignals: signal(w, 3, '6') })),
  'no-verification-key': async (f) => {
    f.cust.vkey.value = undefined;
    await f.give(f.wire);
  },
  'unknown-circuit': changed((w) => ({ ...w, circuitId: 'd'.repeat(64) })),
  'proof-does-not-verify': async (f) => {
    f.cust.verdict.ok = false;
    await f.give(f.wire);
  },
};
const HELD_FIRST: Partial<Record<Hop1, number>> = { 'already-answered': 1, 'too-soon': 1 };

/** The date S forwarded from its sub-supplier T: a change inside `upstream`; the outer proof is untouched. */
const inner = (w: WireBoundProof, change: Partial<WireBoundProof>): WireBoundProof => {
  const up = w.upstream as NonNullable<WireBoundProof['upstream']>;
  return { ...w, upstream: { ...up, proof: { ...up.proof, ...change } } };
};
const forwarded = (w: WireBoundProof): WireBoundProof => (w.upstream as NonNullable<WireBoundProof['upstream']>).proof;
/** A case that hands the customer S's real two-hop body, changed by `change`. */
const through = (change: (w: WireBoundProof, f: TwoHop) => unknown) => async (f: TwoHop): Promise<void> => {
  await f.give(await change(await f.send(), f));
};
const TWO: Record<Hop2, (f: TwoHop) => Promise<void>> = {
  'upstream-later-than-own': through((w) => ({ ...w, boundDays: 5, publicSignals: signal(w, 3, '5') })),
  'upstream-key-mismatch': through(async (w) => ({
    ...w,
    upstream: { ...(w.upstream as NonNullable<WireBoundProof['upstream']>), signKey: (await siteIdentity(makeSite('other').deps)).signKeyHex },
  })),
  'upstream-is-sender': through(async (w, f) => {
    const own: WireBoundProof = { ...w };
    delete own.upstream;
    return { ...w, upstream: { proof: own, signKey: (await siteIdentity(f.s.deps)).signKeyHex } };
  }),
  'upstream-bad-signature': through((w) => inner(w, { head: { ...forwarded(w).head, size: forwarded(w).head.size + 1 } })),
  'upstream-inclusion-mismatch': through((w) =>
    inner(w, { snapshotLeaf: { ...forwarded(w).snapshotLeaf, size: forwarded(w).snapshotLeaf.size + 1 } }),
  ),
  'upstream-leaf-not-in-log': through((w) => inner(w, { leaf: { ...forwarded(w).leaf, subject: 'another-snapshot' } })),
  'upstream-leaf-is-not-the-commitment': through((w) => inner(w, { commitment: '1' })),
  'upstream-commitment-mismatch': through((w) => inner(w, { publicSignals: signal(forwarded(w), 0, '1') })),
  'upstream-bound-not-on-ladder': through((w) => inner(w, { boundDays: 6, publicSignals: signal(forwarded(w), 3, '6') })),
  'upstream-snapshot-too-old': async (f) => {
    f.later(HEARTBEAT_MS); // S still plans with T's date: exactly one cadence old is current
    const w = await f.send();
    f.c.clock.now += 1000; // by the time C reads it, T's plan day is past one cadence while S's own is a second old
    await f.give(w);
  },
  'upstream-unknown-circuit': through((w) => inner(w, { circuitId: 'd'.repeat(64) })),
  'upstream-proof-does-not-verify': async (f) => {
    const w = await f.send();
    f.c.deps.verifyGroth16 = async (_k, signals) => signals[0] !== forwarded(w).publicSignals[0];
    await f.give(w);
  },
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

/** Exactly one local row for this reason, and nothing else came of the proof except `held` dates the case accepted first. */
async function expectRow(cust: Site, orgSup: string, reason: ProofRejection, held: number): Promise<Crossing> {
  const rows = (await timeline(cust, orgSup)).filter((c) => c.kind === 'proof-rejected');
  expect(rows.map((r) => r.rejected)).toEqual([reason]);
  const row = rows[0] as Crossing;
  expect(row.costBits).toBe(0);
  expect(row.ref).toMatch(ULID);
  expect(Object.keys(row).sort()).toEqual(['at', 'costBits', 'kind', 'n', 'ref', 'rejected']); // an id, a code, a cost: no value from the sender
  expect(cust.logs).toContain(JSON.stringify({ event: 'proof.rejected', partner: orgSup, reason })); // the log line stays
  expect(await cust.store.list('proof:')).toHaveLength(held);
  expect(cust.platform.jira.comments).toHaveLength(held);
  expect((await loadAccount(cust.deps, orgSup, `ticket:${ISSUE}`)).spentBits).toBe(0); // the receiver is never charged
  const accounts = await loadAccounts(cust.deps, orgSup, `ticket:${ISSUE}`);
  expect([...accounts.ticket.entries, ...accounts.relationship.entries]).toEqual([]); // and no entry is written either
  return row;
}

describe('the customer lists a verified date its own check refused, for every reason there is', () => {
  for (const reason of Object.keys(ONE) as Hop1[]) {
    it(`first hop: ${reason}`, async () => {
      const f = await oneHop();
      await ONE[reason](f);
      await expectRow(f.cust, f.orgSup, reason, HELD_FIRST[reason] ?? 0);
    });
  }

  for (const reason of Object.keys(TWO) as Hop2[]) {
    it(`sub-supplier date inside it: ${reason}`, async () => {
      const f = await twoHop();
      await TWO[reason](f);
      await expectRow(f.c, f.orgSup, reason, 0);
    });
  }
});

describe('what the row is, and what it is not', () => {
  it('the supplier is told nothing, keeps its own row and charge, and the customer lists the same proof id', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
    issue(sup, 'SUP-3', 2, []);
    sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
    cust.verdict.ok = false; // the customer's own pairing check says no
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const sent = await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, 3, inclusion.seq),
    });
    expect(sent).toEqual({ ok: true }); // the supplier's reply is the one it gets for a date that was taken

    const mine = await timeline(sup, orgCust);
    expect(mine.map((c) => c.kind)).not.toContain('proof-rejected');
    const proofRow = mine.find((c) => c.kind === 'proof');
    expect(proofRow).toBeDefined();
    expect(sup.logs.some((l) => l.includes('proof.rejected'))).toBe(false);
    expect((await loadAccount(sup.deps, orgCust, `ticket:${ISSUE}`)).spentBits).toBeGreaterThan(0); // charged, as D-138 says

    const theirs = await expectRow(cust, orgSup, 'proof-does-not-verify', 0);
    expect(theirs.ref).toBe(proofRow?.ref); // the same id on both sides: an auditor can match the two Inspectors
    expect((await timeline(cust, orgSup)).some((c) => c.verifiedBound !== undefined)).toBe(false);
  });

  it('a body that cannot be read at all gets a local id, not one taken from it', async () => {
    const f = await oneHop();
    await f.give({ id: '../../other', head: {} });
    const row = await expectRow(f.cust, f.orgSup, 'malformed', 0);
    expect(row.ref).not.toBe('../../other');
  });

  it('a second refusal is a second row, numbered after the first; an accepted date is still a proof row', async () => {
    const f = await oneHop();
    await f.give({ nonsense: true });
    f.cust.verdict.ok = false;
    await f.give(f.wire);
    f.cust.verdict.ok = true;
    expect(await f.give(f.wire)).toBe(true);
    const rows = await timeline(f.cust, f.orgSup);
    expect(rows.map((c) => c.n)).toEqual(rows.map((_, i) => i));
    const mine = rows.filter((c) => c.kind === 'proof-rejected' || c.kind === 'proof'); // the pairing and the request wrote others
    expect(mine.map((c) => (c.kind === 'proof-rejected' ? c.rejected : c.kind))).toEqual(['malformed', 'proof-does-not-verify', 'proof']);
  });

  it('a sender this site is not paired with leaves no row anywhere (the inbound handler never lets one this far)', async () => {
    const f = await oneHop();
    expect(await handleProof(f.cust.deps, FOREIGN, f.wire)).toBe(false);
    expect(await f.cust.store.list(K.crossingPrefix(FOREIGN))).toEqual([]);
    expect((await timeline(f.cust, f.orgSup)).filter((c) => c.kind === 'proof-rejected')).toEqual([]);
  });
});
