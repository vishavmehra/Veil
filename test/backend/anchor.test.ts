// Public anchoring on a fake site (roadmap §2.2 item 10): what is sent to the time-stamp service, what is kept, what the hourly
// heartbeat stamps and how often, how the verified-date file and the closed transcript carry the stamp, and that a service that
// fails or lies changes nothing else. The service is a function (`attachTsa`); nothing here touches a network.
import {
  ANCHOR_PER_BEAT,
  ANCHOR_RECEIPT_MAX_BYTES,
  ANCHOR_SCAN,
  ANCHOR_SERVICE,
  ANCHOR_TIMEOUT_MS,
  ANCHOR_URL,
  anchorDigest,
  buildTimestampRequest,
  checkAnchor,
  parseSignedTranscript,
  verifySignedTranscript,
  type DateFile,
  type Head,
} from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { appendToLog, currentHead } from '../../src/resolvers/log';
import { anchorHead, anchorOf, stampedHeadIncluding, type StoredAnchor } from '../../src/state/anchor';
import { K } from '../../src/state/keys';
import { anchorBeat } from '../../src/triggers/anchor';
import { onHeartbeat } from '../../src/triggers/heartbeat';
import { makeDateFile } from '../helpers/date-file';
import { attachTsa } from '../helpers/fake-tsa';
import { PRIMS } from '../helpers/transcript-file';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, type Site } from './harness';

/** A site with `n` leaves in its log and the fake service attached. */
async function siteWithLog(n = 2) {
  const site = makeSite('a');
  const tsa = attachTsa(site);
  for (let i = 0; i < n; i++) await grow(site);
  return { site, tsa };
}

let counter = 0;
const grow = (site: Site) =>
  appendToLog(site.deps, { type: 'issue.created', subject: `ACME-${++counter}`, actorHash: '1', sourceAt: site.clock.now, sourceId: `src-${counter}`, digest: '2' });

const stored = (site: Site) => site.store.list<StoredAnchor>(K.anchorPrefix).then((rows) => rows.map((r) => r.value));

describe('anchorHead: one head, once', () => {
  it('sends the 59-byte request for the digest of the head, to the configured address, with the configured limits, and nothing else', async () => {
    const { site, tsa } = await siteWithLog();
    const head = await currentHead(site.deps);
    expect(await anchorHead(site.deps, head)).toBe('stamped');
    expect(tsa.calls).toHaveLength(1);
    const call = tsa.calls[0]!;
    expect(call.url).toBe(ANCHOR_URL);
    expect(call.limits).toEqual({ timeoutMs: ANCHOR_TIMEOUT_MS, maxBytes: ANCHOR_RECEIPT_MAX_BYTES });
    expect(Array.from(call.request)).toEqual(Array.from(buildTimestampRequest(anchorDigest(head, sha256Hex))));
    // The request is 59 bytes of structure and a digest: it holds no head field, partner, ticket or name.
    const text = new TextDecoder('latin1').decode(call.request);
    // B-63: the head size is a one- or two-digit number that random digest bytes contain by chance, so it is not
    // searched for as text. The exact-bytes check above already pins the whole request to the digest alone.
    for (const secret of [head.root, head.org, head.sig]) expect(text).not.toContain(secret);
  });

  it('keeps the head, a record that agrees with it and the service reply, and the stored record checks against the head', async () => {
    const { site } = await siteWithLog();
    const head = await currentHead(site.deps);
    await anchorHead(site.deps, head);
    const kept = await anchorOf(site.deps, head);
    expect(kept).toMatchObject({ v: 1, head, record: { v: 1, service: ANCHOR_SERVICE, digest: anchorDigest(head, sha256Hex) } });
    expect(checkAnchor(kept?.record, head, sha256Hex, kept?.receipt)).toMatchObject({ ok: true, receipt: true, service: ANCHOR_SERVICE });
    expect(kept?.record.anchoredAt).toBe(new Date(site.clock.now).toISOString());
  });

  it('does not ask again for a head it holds, and asks again for the next head', async () => {
    const { site, tsa } = await siteWithLog();
    const head = await currentHead(site.deps);
    expect(await anchorHead(site.deps, head)).toBe('stamped');
    expect(await anchorHead(site.deps, head)).toBe('known');
    expect(tsa.calls).toHaveLength(1);
    await grow(site);
    expect(await anchorHead(site.deps, await currentHead(site.deps))).toBe('stamped');
    expect(tsa.calls).toHaveLength(2);
    expect(await stored(site)).toHaveLength(2);
  });

  it('is unavailable, and asks nothing, on a build without the egress', async () => {
    const { site } = await siteWithLog();
    delete site.platform.fetchTimestamp;
    expect(await anchorHead(site.deps, await currentHead(site.deps))).toBe('unavailable');
    expect(await stored(site)).toEqual([]);
  });

  it('a service that fails, lies or is silent stores nothing, throws nothing, and logs only a status or a reason', async () => {
    const { site, tsa } = await siteWithLog();
    const head = await currentHead(site.deps);
    for (const mode of ['http-error', 'throws', 'garbage', 'other-digest', 'refuses', 'too-large', 'empty'] as const) {
      tsa.mode = mode;
      expect(await anchorHead(site.deps, head), mode).toBe('failed');
    }
    expect(await stored(site)).toEqual([]);
    const lines = site.logs.filter((l) => l.includes('anchor.'));
    expect(lines).toHaveLength(7);
    for (const l of lines) for (const secret of [head.root, head.org, head.sig, anchorDigest(head, sha256Hex)]) expect(l).not.toContain(secret);
    tsa.mode = 'ok';
    expect(await anchorHead(site.deps, head)).toBe('stamped'); // the next try is a fresh one
  });
});

describe('anchorBeat: what the hourly heartbeat stamps', () => {
  it('asks nothing for an empty log, and does not make the site\'s keys', async () => {
    const site = makeSite('a');
    const tsa = attachTsa(site);
    expect(await anchorBeat(site.deps)).toBe(0);
    expect(tsa.calls).toHaveLength(0);
    expect(site.store.data.size).toBe(0);
  });

  it('stamps the current head once, then nothing until the log grows', async () => {
    const { site, tsa } = await siteWithLog();
    expect(await anchorBeat(site.deps)).toBe(1);
    expect(await anchorBeat(site.deps)).toBe(0);
    expect(tsa.calls).toHaveLength(1);
    await grow(site);
    expect(await anchorBeat(site.deps)).toBe(1);
    expect(tsa.calls).toHaveLength(2);
  });

  it('does nothing without the egress, and a store that fails does not escape', async () => {
    const { site } = await siteWithLog();
    site.store.failOn = (k) => k.startsWith('anchor:');
    await expect(anchorBeat(site.deps)).resolves.toBe(0);
    delete site.platform.fetchTimestamp;
    expect(await anchorBeat(site.deps)).toBe(0);
  });

  /** A date this site received: only the parts the beat reads. */
  const received = async (site: Site, byte: number, at: number, id: string) => {
    const { file } = makeDateFile({ byte });
    await site.store.set(K.proof(id), { v: 1, id, partner: 'b'.repeat(32), boundDays: 7, milestoneRef: '1', issueKey: 'ACME-1', receivedAt: at, forward: { proof: file.proof, signKey: file.signKey } });
    return file.proof.head;
  };

  it('also stamps the heads of dates this site received, newest first, at most ANCHOR_PER_BEAT in all', async () => {
    const { site, tsa } = await siteWithLog();
    const heads: Head[] = [];
    for (let i = 0; i < 5; i++) heads.push(await received(site, i + 2, 1000 + i, `01ARZ3NDEKTSV4RRFFQ69G5FA${i}`));
    expect(await anchorBeat(site.deps)).toBe(ANCHOR_PER_BEAT);
    // Its own head first, then the newest two received.
    expect(tsa.calls.map((c) => Array.from(c.request.subarray(24, 56)).map((x) => x.toString(16).padStart(2, '0')).join(''))).toEqual([
      anchorDigest(await currentHead(site.deps), sha256Hex),
      anchorDigest(heads[4]!, sha256Hex),
      anchorDigest(heads[3]!, sha256Hex),
    ]);
    expect(await anchorBeat(site.deps)).toBe(ANCHOR_PER_BEAT); // the next three of the older ones
    expect(await anchorBeat(site.deps)).toBe(0); // all held: two more were left, and none is asked for twice
    expect(tsa.calls).toHaveLength(1 + 5);
  });

  it('looks at no more than ANCHOR_SCAN received dates', async () => {
    const { site, tsa } = await siteWithLog();
    for (let i = 0; i < ANCHOR_SCAN + 3; i++) await received(site, (i % 200) + 2, 1000 + i, `01ARZ3NDEKTSV4RRFFQ69G${String(i).padStart(4, '0')}`);
    for (let beat = 0; beat < 12; beat++) await anchorBeat(site.deps);
    expect(tsa.calls.length).toBeLessThanOrEqual(1 + ANCHOR_SCAN);
  });

  it('stops at the first failure: a service that just failed is not asked again in the same beat', async () => {
    const { site, tsa } = await siteWithLog();
    await received(site, 2, 1000, '01ARZ3NDEKTSV4RRFFQ69G5FA0');
    await received(site, 3, 1001, '01ARZ3NDEKTSV4RRFFQ69G5FA1');
    tsa.mode = 'http-error';
    expect(await anchorBeat(site.deps)).toBe(0);
    expect(tsa.calls).toHaveLength(1);
  });
});

describe('the heartbeat', () => {
  it('reports how many heads it stamped, and a failing service does not change what else it does', async () => {
    const { site, tsa } = await siteWithLog();
    expect(await onHeartbeat(site.deps)).toMatchObject({ anchored: 1, flushed: 0 });
    await grow(site);
    tsa.mode = 'throws';
    expect(await onHeartbeat(site.deps)).toMatchObject({ anchored: 0 });
    expect((await site.store.get<{ at: number }>(K.heartbeat))?.at).toBe(site.clock.now);
    expect(site.logs.some((l) => l.includes('heartbeat.ran'))).toBe(true);
  });

  it('on a site with no egress stamps nothing and reports zero', async () => {
    const site = makeSite('a');
    expect(await onHeartbeat(site.deps)).toMatchObject({ anchored: 0 });
  });
});

describe('the verified-date file', () => {
  const PARTNER = 'b'.repeat(32);
  const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
  async function holdDate(site: Site) {
    const { file } = makeDateFile({ byte: 3 });
    await site.store.set(K.proof(ID), { v: 1, id: ID, partner: PARTNER, boundDays: 7, milestoneRef: '1', issueKey: 'ACME-1', receivedAt: 1000, forward: { proof: file.proof, signKey: file.signKey } });
    return file;
  }

  it('has no anchor until the head is stamped, and then carries the record and the receipt, which check against the head', async () => {
    const { site } = await siteWithLog();
    const file = await holdDate(site);
    const before = (await call(site, 'schedule.exportDate', { partner: PARTNER, proofId: ID })).file;
    expect(before.anchor).toBeUndefined();
    expect(before.anchorReceipt).toBeUndefined();

    await anchorBeat(site.deps);
    const after: DateFile = (await call(site, 'schedule.exportDate', { partner: PARTNER, proofId: ID })).file;
    expect(after.anchor?.digest).toBe(anchorDigest(file.proof.head, sha256Hex));
    expect(checkAnchor(after.anchor, file.proof.head, sha256Hex, after.anchorReceipt)).toMatchObject({ ok: true, receipt: true });
    // What is handed out is what the verifier reads back, unchanged by a trip through JSON.
    expect(JSON.parse(JSON.stringify(after))).toEqual(after);
  });
});

describe('the signed transcript of a closed exchange', () => {
  async function closedExchange() {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const tsa = attachTsa(a);
    const first = await ask(b, orgA, PUBLIC_PROBE);
    await call(a, 'gate.recordAnswer', { probeId: first, value: 2, tick: 0, fileHash: 'a'.repeat(64) });
    return { a, b, orgA, orgB, tsa };
  }

  it('is stamped at once on closing, and the export carries the stamped head, its record and the receipt', async () => {
    const { a, orgB, tsa } = await closedExchange();
    expect((await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE })).closed).toBeUndefined();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    expect(tsa.calls).toHaveLength(1);

    const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
    const v = verifySignedTranscript(parseSignedTranscript(JSON.parse(JSON.stringify(doc))) as typeof doc, PRIMS);
    expect(v.ok).toBe(true);
    expect(v.checks.find((c) => c.id === 'closed-anchor')).toEqual({ id: 'closed-anchor', status: 'pass' });
    expect(v.facts?.anchor).toMatchObject({ service: ANCHOR_SERVICE, receipt: true });
    expect(tsa.calls).toHaveLength(1); // exporting asks nothing
  });

  it('still carries that stamp after the log has grown, as long as an earlier stamped head includes the closing leaf', async () => {
    const { a, orgB, tsa } = await closedExchange();
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const stamped = (await stored(a))[0]!;
    await grow(a);
    await grow(a);
    const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
    expect(doc.closed?.head).toEqual(stamped.head);
    expect(doc.closed?.head.size).toBeLessThan((await currentHead(a.deps)).size);
    expect(verifySignedTranscript(doc, PRIMS).ok).toBe(true);
    expect(tsa.calls).toHaveLength(1);
    const leafSeq = doc.closed!.leaf.seq;
    expect((await stampedHeadIncluding(a.deps, doc.owner.org, leafSeq))?.head).toEqual(stamped.head);
    expect(await stampedHeadIncluding(a.deps, doc.owner.org, stamped.head.size)).toBeUndefined();
    expect(await stampedHeadIncluding(a.deps, 'f'.repeat(32), leafSeq)).toBeUndefined();
  });

  it('closing still works, and the export has no anchor, when the service is down; a later beat adds one', async () => {
    const { a, orgB, tsa } = await closedExchange();
    tsa.mode = 'throws';
    const done = await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    expect(done.ok).toBe(true);
    const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
    expect(doc.closed).toBeDefined();
    expect(doc.closed?.anchor).toBeUndefined();
    expect(verifySignedTranscript(doc, PRIMS).checks.find((c) => c.id === 'closed-anchor')?.status).toBe('skipped');
    tsa.mode = 'ok';
    expect(await anchorBeat(a.deps)).toBe(1);
    const later = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
    expect(later.closed?.anchor).toBeDefined();
    expect(verifySignedTranscript(later, PRIMS).ok).toBe(true);
  });

  it('on a build without the egress, closing and exporting are as they were', async () => {
    const { a, orgB } = await closedExchange();
    delete a.platform.fetchTimestamp;
    await call(a, 'inspector.close', { partner: orgB, scope: SCOPE });
    const doc = await call(a, 'inspector.exportSigned', { partner: orgB, scope: SCOPE });
    expect(doc.closed?.anchor).toBeUndefined();
    expect(verifySignedTranscript(doc, PRIMS).ok).toBe(true);
  });
});
