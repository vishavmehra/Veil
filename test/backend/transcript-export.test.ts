// Signed transcript export, closing an exchange, and the verified-date file, on two fake sites that talk through their real
// inbound handlers (design-doc §14.2, §15; acceptance AT-09 and AT-10). Site `a` owns the data, site `b` asks.
import {
  parseClosureNotice,
  parseDateFile,
  parseSignedTranscriptText,
  verifyDateFile,
  verifyInclusion,
  verifySignedTranscript,
  type ClosureNotice,
  type DateFilePrims,
  type Leaf,
  type SignedTranscript,
} from '@veil/core';
import { hashNode } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { callResolver } from '../../src/resolvers';
import { closedDigestOf, receiveClosure } from '../../src/resolvers/closure';
import { consistencyFor, currentHead, inclusionFor, leafHashOf } from '../../src/resolvers/log';
import { K } from '../../src/state/keys';
import { getPartner, setFlag } from '../../src/state/partners';
import { transcriptJson, verifyTranscriptText } from '../../static/shared/transcript';
import { CIRCUIT_ID } from '../helpers/date-file';
import { attachTsa } from '../helpers/fake-tsa';
import { PRIMS } from '../helpers/transcript-file';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE, type Site } from './harness';

const HASH = 'a'.repeat(64);

/** Two answered probes and one refused: five entries, four of them released decisions or answers. */
async function exchange(): Promise<{ a: Site; b: Site; orgA: string; orgB: string }> {
  const a = makeSite('a');
  const b = makeSite('b');
  const { orgA, orgB } = await pair(a, b);
  const first = await ask(b, orgA, PUBLIC_PROBE);
  await call(a, 'gate.recordAnswer', { probeId: first, value: 2, tick: 0, fileHash: HASH });
  const second = await ask(b, orgA, SECRET_PROBE);
  await call(a, 'gate.recordAnswer', { probeId: second, value: true, tick: 0, fileHash: HASH });
  await ask(b, orgA, SEALED_PROBE);
  return { a, b, orgA, orgB };
}

const sizeOf = async (s: Site): Promise<number> => (await currentHead(s.deps)).size;

/** Every `transcript.closed` leaf of a site's log, oldest first. */
async function closedLeaves(s: Site): Promise<Leaf[]> {
  const rows = await s.store.list<{ leaf: Leaf }>(K.leafPrefix);
  return rows
    .map((r) => r.value.leaf)
    .filter((l) => l.type === 'transcript.closed')
    .sort((x, y) => x.seq - y.seq);
}

/** The leaf is in the site's own signed head: the path hashes to the head's root. */
async function provable(s: Site, leaf: Leaf): Promise<boolean> {
  const head = await currentHead(s.deps);
  const path = await inclusionFor(s.deps, leaf.seq, head.size);
  return verifyInclusion(leafHashOf(leaf), path, BigInt(head.root), hashNode);
}

async function signed(a: Site, orgB: string): Promise<SignedTranscript> {
  return call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
}

const failedIds = (doc: SignedTranscript): string[] =>
  verifySignedTranscript(doc, PRIMS)
    .checks.filter((c) => c.status === 'fail')
    .map((c) => c.id);

describe('inspector.exportSigned', () => {
  it('signs the whole chain with the site key; every check that can be made passes, and the closing record is skipped while open', async () => {
    const { a, orgA, orgB } = await exchange();
    const doc = await signed(a, orgB);
    expect(doc.v).toBe(2);
    expect(doc.owner.org).toBe(orgA);
    expect(doc.partner.org).toBe(orgB);
    expect(doc.scope).toBe(SCOPE);
    expect(doc.count).toBe(doc.entries.length);
    expect(doc.closed).toBeUndefined();

    const v = verifySignedTranscript(doc, PRIMS);
    expect(v.ok).toBe(true);
    expect(v.checks.find((c) => c.id === 'closed-leaf')?.status).toBe('skipped');
    expect(v.facts).toMatchObject({ owner: orgA, partner: orgB, scope: SCOPE, entries: 5, released: 4, refused: 1, closed: false });
  });

  it('is what a file download holds: the text parses back to a document that still verifies', async () => {
    const { a, orgB } = await exchange();
    const text = JSON.stringify(await signed(a, orgB), null, 2);
    const back = parseSignedTranscriptText(text);
    expect(back).toBeDefined();
    expect(verifySignedTranscript(back as SignedTranscript, PRIMS).ok).toBe(true);
  });

  it('refuses a partner the ticket does not answer, an unknown partner and a bad scope; the unsigned export is unchanged', async () => {
    const { a, orgB } = await exchange();
    const other = 'f'.repeat(32);
    await expect(call(a, 'inspector.exportSigned', { partner: other, scope: SCOPE })).rejects.toThrow(/another partner/);
    await expect(call(a, 'inspector.exportSigned', { partner: orgB, scope: 'relationship' })).rejects.toThrow(/bad partner or scope/);
    await expect(call(a, 'inspector.exportSigned', { partner: 'nope', scope: SCOPE })).rejects.toThrow(/bad partner or scope/);
    const plain = await call(a, 'inspector.export', { partner: orgB, scope: SCOPE });
    expect(plain).toHaveLength(5);
    expect(plain.map((e) => e.hash)).toEqual((await signed(a, orgB)).entries.map((e) => e.hash));
  });

  it('a ticket nobody has asked about exports an empty signed chain, which verifies and says it ends at nothing', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgB } = await pair(a, b);
    const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: 'ticket:ACME-99' });
    expect(doc.count).toBe(0);
    expect(verifySignedTranscript(doc, PRIMS).ok).toBe(true);
  });
});

describe('inspector.close (AT-10): both witness logs record the closing', () => {
  it('after a full round trip both logs grow by exactly one transcript.closed leaf, the same facts on each, each provable in its own head', async () => {
    const { a, b, orgA, orgB } = await exchange();
    const [sizeA, sizeB] = [await sizeOf(a), await sizeOf(b)];
    expect(await closedLeaves(a)).toHaveLength(0);
    expect(await closedLeaves(b)).toHaveLength(0);

    const closed = await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    expect(closed).toMatchObject({ ok: true, count: 5 });

    expect(await sizeOf(a)).toBe(sizeA + 1);
    expect(await sizeOf(b)).toBe(sizeB + 1);
    const [onA, onB] = [await closedLeaves(a), await closedLeaves(b)];
    expect(onA).toHaveLength(1);
    expect(onB).toHaveLength(1);
    const digest = closedDigestOf({ owner: orgA, scope: SCOPE, count: closed.count, finalHash: closed.finalHash });
    expect(onA[0]).toMatchObject({ subject: SCOPE, digest });
    expect(onB[0]).toMatchObject({ subject: SCOPE, digest });
    expect(await provable(a, onA[0] as Leaf)).toBe(true);
    expect(await provable(b, onB[0] as Leaf)).toBe(true);
    // The asker's leaf is its own: not a copy of the owner's, so neither log can be replayed into the other.
    expect(onB[0]?.salt).not.toBe(onA[0]?.salt);
    expect(onB[0]?.actorHash).not.toBe(onA[0]?.actorHash);
  });

  it('the closing is a row in both Inspectors, at no cost', async () => {
    const { a, b, orgA, orgB } = await exchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const mine = await call(a, 'inspector.timeline', { partner: orgB, cursor: null });
    const theirs = await call(b, 'inspector.timeline', { partner: orgA, cursor: null });
    for (const page of [mine, theirs]) {
      const rows = page.items.filter((c) => c.kind === 'closed');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ ref: SCOPE, costBits: 0 });
    }
  });

  it('closing again changes neither log; the notice is sent again and the asker takes it without a second leaf', async () => {
    const { a, b, orgB } = await exchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const [sizeA, sizeB] = [await sizeOf(a), await sizeOf(b)];
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    expect(await sizeOf(a)).toBe(sizeA);
    expect(await sizeOf(b)).toBe(sizeB);
    expect(await closedLeaves(a)).toHaveLength(1);
    expect(await closedLeaves(b)).toHaveLength(1);
  });

  it('a chain that grew after closing is a new ending: closing again adds one more leaf on each side, and the older leaf is still there', async () => {
    const { a, b, orgA, orgB } = await exchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    await ask(b, orgA, PUBLIC_PROBE);
    const grown = await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    expect(grown.count).toBe(6);
    const [onA, onB] = [await closedLeaves(a), await closedLeaves(b)];
    expect(onA).toHaveLength(2);
    expect(onB).toHaveLength(2);
    expect(onA.map((l) => l.digest)).toEqual(onB.map((l) => l.digest));
    expect(new Set(onA.map((l) => l.digest)).size).toBe(2);
  });

  it('the signed export then carries the closing record, and the file proves itself offline: key, signature, head, path and leaf', async () => {
    const { a, orgA, orgB } = await exchange();
    attachTsa(a); // roadmap §2.2 #10: with a public time-stamp service the closing head is anchored, so the anchor check is made too
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const doc = await signed(a, orgB);
    expect(doc.closed?.leaf).toMatchObject({ type: 'transcript.closed', subject: SCOPE });
    const v = verifySignedTranscript(doc, PRIMS);
    expect(v.ok).toBe(true);
    expect(v.checks.filter((c) => c.status === 'skipped')).toEqual([]);
    expect(v.checks.find((c) => c.id === 'closed-anchor')?.status).toBe('pass');
    expect(v.facts).toMatchObject({ owner: orgA, closed: true, entries: 5 });
  });

  it('a chain that grew since the closing exports signed but open: the old closing record is not attached to a longer chain', async () => {
    const { a, b, orgA, orgB } = await exchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    await ask(b, orgA, PUBLIC_PROBE);
    const doc = await signed(a, orgB);
    expect(doc.closed).toBeUndefined();
    expect(verifySignedTranscript(doc, PRIMS)).toMatchObject({ ok: true, facts: { entries: 6, closed: false } });
  });

  it('there is nothing to close before a question was decided, and nobody else can close the ticket', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgB } = await pair(a, b);
    await expect(call(a, 'inspector.close', { partner: orgB, scope: 'ticket:ACME-99' })).rejects.toThrow(/nothing to close/);
    expect(await closedLeaves(a)).toHaveLength(0);
    const { a: a2 } = await exchange();
    await expect(call(a2, 'inspector.close', { partner: 'e'.repeat(32), scope: SCOPE })).rejects.toThrow(/another partner/);
    expect(await closedLeaves(a2)).toHaveLength(0);
  });

  it('the data owner site is the only one that can close: the asker has no chain for the ticket', async () => {
    const { b, orgA } = await exchange();
    await expect(call(b, 'inspector.close', { partner: orgA, scope: SCOPE })).rejects.toThrow(/nothing to close/);
    expect(await closedLeaves(b)).toHaveLength(0);
  });

});

describe('a portal panel open on one ticket cannot export or close another (SEC-04)', () => {
  const portalPanel = { type: 'jiraServiceManagement:portalRequestDetailPanel', request: { key: 'ACME-12', typeId: '7' }, portal: { id: '1' } };

  it('refuses both before anything is read or written, and still works on its own ticket', async () => {
    const { a, orgB } = await exchange();
    const via = <N extends 'inspector.exportSigned' | 'inspector.close'>(name: N, scope: string) =>
      callResolver(a.deps, name, { partner: orgB, scope } as never, { accountId: 'acct-1', extension: portalPanel });
    await expect(via('inspector.exportSigned', 'ticket:ACME-99')).rejects.toThrow(/different ticket/);
    await expect(via('inspector.close', 'ticket:ACME-99')).rejects.toThrow(/different ticket/);
    expect(await closedLeaves(a)).toHaveLength(0);
    expect(await via('inspector.close', SCOPE)).toMatchObject({ ok: true, count: 5 });
    expect(await closedLeaves(a)).toHaveLength(1);
  });
});

describe('the asker checks a closing notice before it writes anything', () => {
  /** The owner closes while the asker's inbound is down, so the asker has no leaf yet and the notice can be handed over by hand. */
  async function undelivered() {
    const { a, b, orgA, orgB } = await exchange();
    b.down.value = true;
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    b.down.value = false;
    const doc = await signed(a, orgB);
    const closed = doc.closed;
    if (closed === undefined) throw new Error('closing record missing');
    const pin = (await getPartner(b.deps, orgA))?.pinnedHead;
    if (pin === undefined) throw new Error('no pin');
    const notice: ClosureNotice = {
      kind: 'transcript.closed',
      v: 1,
      scope: SCOPE,
      count: doc.count,
      finalHash: doc.finalHash,
      leaf: closed.leaf,
      inclusion: closed.inclusion,
      head: closed.head,
      ...(pin.size < closed.head.size ? { consistency: await consistencyFor(a.deps, pin.size, closed.head.size) } : {}),
    };
    expect(await closedLeaves(b)).toHaveLength(0);
    return { a, b, orgA, orgB, notice };
  }

  it('the well-formed notice is taken: one leaf, once, however often it arrives', async () => {
    const { b, orgA, notice } = await undelivered();
    expect(await receiveClosure(b.deps, orgA, JSON.parse(JSON.stringify(notice)))).toBe(true);
    expect(await closedLeaves(b)).toHaveLength(1);
    expect(await receiveClosure(b.deps, orgA, notice)).toBe(true);
    expect(await closedLeaves(b)).toHaveLength(1);
  });

  it('is not taken when it is not a notice, comes from a stranger, or is for a ticket this site never asked about', async () => {
    const { b, orgA, notice } = await undelivered();
    expect(await receiveClosure(b.deps, orgA, { kind: 'transcript.closed' })).toBe(false);
    expect(await receiveClosure(b.deps, 'c'.repeat(32), notice)).toBe(false);
    expect(await receiveClosure(b.deps, orgA, { ...notice, scope: 'ticket:ACME-77' })).toBe(false);
    expect(await closedLeaves(b)).toHaveLength(0);
  });

  it('is not taken when its facts do not match its leaf: a different count or last hash names another ending', async () => {
    const { b, orgA, notice } = await undelivered();
    expect(await receiveClosure(b.deps, orgA, { ...notice, count: notice.count + 1 })).toBe(false);
    expect(await receiveClosure(b.deps, orgA, { ...notice, finalHash: 'b'.repeat(64) })).toBe(false);
    expect(await closedLeaves(b)).toHaveLength(0);
  });

  it('is not taken when the leaf is not in the head, or the head is not the owner\'s', async () => {
    const { b, orgA, notice } = await undelivered();
    const moved = { ...notice, inclusion: { ...notice.inclusion, seq: notice.inclusion.seq + 1 } };
    expect(await receiveClosure(b.deps, orgA, moved)).toBe(false);
    const forgedHead = { ...notice, head: { ...notice.head, sig: '0'.repeat(notice.head.sig.length) } };
    expect(await receiveClosure(b.deps, orgA, forgedHead)).toBe(false);
    expect(await closedLeaves(b)).toHaveLength(0);
  });

  it('is not taken from a partner whose history was flagged', async () => {
    const { b, orgA, notice } = await undelivered();
    await setFlag(b.deps, orgA, 'history-rewritten');
    expect(await receiveClosure(b.deps, orgA, notice)).toBe(false);
    expect(await closedLeaves(b)).toHaveLength(0);
  });

  it('the notice that was sent is one the shared parser reads', async () => {
    const { notice } = await undelivered();
    expect(parseClosureNotice(JSON.parse(JSON.stringify(notice)))).toEqual(notice);
  });
});

describe('AT-09: the header and the ending of a transcript are under a signature', () => {
  /** The same chain as an old, unsigned file (`{ v: 1, partner, scope, entries }`) and as the signed export. */
  async function both() {
    const { a, orgB } = await exchange();
    const entries = await call(a, 'inspector.export', { partner: orgB, scope: SCOPE });
    return { legacy: transcriptJson(orgB, SCOPE, entries), signedDoc: await signed(a, orgB), orgB };
  }

  it('an unsigned v1 file still passes after its partner and ticket are rewritten: this is the weakness the signed file removes', async () => {
    const { legacy } = await both();
    expect(verifyTranscriptText(legacy)).toEqual({ ok: true, entries: 5 });
    const doc = JSON.parse(legacy) as { partner: string; scope: string };
    const forged = JSON.stringify({ ...doc, partner: 'd'.repeat(32), scope: 'ticket:OTHER-1' });
    expect(verifyTranscriptText(forged)).toEqual({ ok: true, entries: 5 });
  });

  it('an unsigned v1 file still passes after its tail is cut: nothing in it says how long the chain was', async () => {
    const { legacy } = await both();
    const doc = JSON.parse(legacy) as { entries: unknown[] };
    for (const keep of [4, 2, 1]) {
      const cut = JSON.stringify({ ...doc, entries: doc.entries.slice(0, keep) });
      expect(verifyTranscriptText(cut)).toEqual({ ok: true, entries: keep });
    }
  });

  it('the signed file fails when its partner, ticket or owner is rewritten', async () => {
    const { signedDoc } = await both();
    expect(verifySignedTranscript(signedDoc, PRIMS).ok).toBe(true);
    const forged: SignedTranscript[] = [
      { ...signedDoc, partner: { ...signedDoc.partner, org: 'd'.repeat(32) } },
      { ...signedDoc, scope: 'ticket:OTHER-1' },
      { ...signedDoc, owner: { ...signedDoc.owner, org: 'd'.repeat(32) } },
      { ...signedDoc, at: '2026-01-01T00:00:00.000Z' },
    ];
    for (const f of forged) expect(failedIds(f), JSON.stringify(f.partner) + f.scope + f.at).toContain(
      f.owner.org === signedDoc.owner.org ? 'signature' : 'key',
    );
  });

  it('the signed file fails when its tail is cut, with or without the count and last hash rewritten to match', async () => {
    const { signedDoc } = await both();
    for (const keep of [4, 2, 1, 0]) {
      const entries = signedDoc.entries.slice(0, keep);
      expect(failedIds({ ...signedDoc, entries }), `cut to ${keep}`).toContain('ending');
      const last = entries[keep - 1];
      const refit = { ...signedDoc, entries, count: keep, finalHash: last === undefined ? signedDoc.finalHash : last.hash };
      expect(failedIds(refit), `refit at ${keep}`).toContain('signature');
    }
  });

  it('a closed signed file fails when cut as well, and the closing record no longer matches it', async () => {
    const { a, orgB } = await exchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const doc = await signed(a, orgB);
    const cut = { ...doc, entries: doc.entries.slice(0, 3) };
    expect(failedIds(cut)).toContain('ending');
    const refit = { ...cut, count: 3, finalHash: cut.entries[2]?.hash ?? '' };
    expect(failedIds(refit)).toEqual(expect.arrayContaining(['signature', 'closed-leaf']));
  });
});

describe('schedule.exportDate: the verified date as the file the open verifier reads', () => {
  const ISSUE = 'CUST-7';
  const circuit = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  const prims = (): DateFilePrims => ({
    sha256Hex: PRIMS.sha256Hex,
    hashNode: PRIMS.hashNode,
    leafHash: PRIMS.leafHash,
    headSigOk: PRIMS.headSigOk,
    orgOf: PRIMS.orgOf,
    circuitIds: [CIRCUIT_ID],
    verifyProof: async () => true, // the pairing check is the circuit tests' business; this test is about the file around it
  });

  async function received() {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
    sup.platform.jira.issues.set('SUP-3', { key: 'SUP-3', summary: 'SUP-3', resolved: false, remainingSeconds: 2 * 8 * 3600, blockedBy: [], blocks: [] });
    sup.vkey.value = circuit;
    cust.vkey.value = circuit;
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const commitment = stored?.commitment ?? '';
    await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: {
        id: 'browser-id',
        circuitId: CIRCUIT_ID,
        head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
        snapshotLeaf: { seq: 0, size: 1, path: [] },
        commitment,
        boundDays: 7,
        proof: { pi_a: ['1', '2', '1'] },
        publicSignals: [commitment, snap.milestoneRef, String(snap.milestoneIdx), '7'],
      },
    });
    const rows = await cust.store.list<{ id: string }>('proof:');
    const proofId = rows[0]?.value.id;
    if (proofId === undefined) throw new Error('no proof stored');
    return { sup, cust, orgSup, orgCust, proofId };
  }

  it('hands out a file the verifier reads: it parses, its checks pass, and the head extends the one pinned before the date', async () => {
    const { cust, orgSup, proofId } = await received();
    const out = await call(cust, 'schedule.exportDate', { partner: orgSup, proofId });
    const text = JSON.stringify(out.file);
    expect(parseDateFile(JSON.parse(text))).toEqual(out.file);

    const v = await verifyDateFile(out.file, prims());
    expect(v.ok, JSON.stringify(v.checks.filter((c) => c.status === 'fail'))).toBe(true);
    expect(v.facts).toMatchObject({ boundDays: 7, org: orgSup });
    expect(out.earlier).toBeDefined();
    const withHistory = await verifyDateFile(out.file, prims(), { pinned: out.earlier as NonNullable<typeof out.earlier> });
    expect(withHistory.ok).toBe(true);
    expect(withHistory.checks.find((c) => c.id === 'history')?.status).toBe('pass');
  });

  it('keeps the consistency path the forwarding code drops, and forwarding itself is unchanged', async () => {
    const { cust, orgSup, proofId } = await received();
    const stored = await cust.store.get<{ consistency?: unknown; forward?: { proof: { consistency?: unknown } } }>(`proof:${proofId}`);
    expect(stored?.consistency).toBeDefined();
    expect(stored?.forward?.proof.consistency).toBeUndefined();
    const out = await call(cust, 'schedule.exportDate', { partner: orgSup, proofId });
    expect(out.file.proof.consistency).toEqual(stored?.consistency);
  });

  it('is refused for another partner, an unknown id and a malformed one; nothing is exported', async () => {
    const { cust, orgSup, proofId } = await received();
    await expect(call(cust, 'schedule.exportDate', { partner: 'e'.repeat(32), proofId })).rejects.toThrow(/no such date/);
    await expect(call(cust, 'schedule.exportDate', { partner: orgSup, proofId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).rejects.toThrow(/no such date/);
    await expect(call(cust, 'schedule.exportDate', { partner: orgSup, proofId: 'not an id' })).rejects.toThrow(/bad partner or date/);
  });
});
