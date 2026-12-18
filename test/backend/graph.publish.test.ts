// A verified bound is also written to the Teamwork Graph, after the customer's own checks pass, and never at the cost of
// the proof path (roadmap P1 item 5). Two fake sites, the real handlers, a fake graph.
import { describe, expect, it } from 'vitest';
import type { BoundProof } from '@veil/core';
import { onGraphConnectionChange } from '../../src/graph/connection';
import { fingerprintOf } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { FakeGraph } from '../../src/store/memory';
import { call, makeSite, pair, type Site } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';
const CONNECTION = 'conn-0001';

function seedJira(s: Site): void {
  const issue = (key: string, days: number, blockedBy: string[], resolved = false) =>
    s.platform.jira.issues.set(key, {
      key,
      summary: `secret summary of ${key}`,
      resolved,
      remainingSeconds: days * 8 * 3600,
      blockedBy,
      blocks: [],
    });
  issue('SUP-3', 2, ['SUP-2']);
  issue('SUP-2', 3, ['SUP-1']);
  issue('SUP-1', 9, [], true);
}

const browserProof = (commitment: string, ref: string, idx: number, days: number, seq = 0): BoundProof => ({
  id: 'browser-id',
  circuitId: CIRCUIT_ID,
  head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
  snapshotLeaf: { seq, size: 1, path: [] },
  commitment,
  boundDays: days,
  proof: { pi_a: ['1', '2', '1'] },
  publicSignals: [commitment, ref, String(idx), String(days)],
});

/** Supplier and customer paired, the customer's request open, the supplier's first snapshot committed. */
async function ready() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  seedJira(sup);
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  const graph = new FakeGraph();
  cust.deps.graph = graph;
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  let seq = 0;
  const submit = async (days = 7) => {
    const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
    await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await sup.store.get<{ commitment: string; salt?: string }>(K.snap(snap.snapshotId));
    const commitment = stored?.commitment ?? '';
    await call(sup, 'schedule.submit', {
      partner: orgCust,
      proof: browserProof(commitment, snap.milestoneRef, snap.milestoneIdx, days, seq++),
    });
    return { commitment, salt: stored?.salt, milestoneRef: snap.milestoneRef };
  };
  const connect = () => onGraphConnectionChange(cust.deps, { action: 'CREATED', connectionId: CONNECTION });
  return { sup, cust, orgSup, orgCust, graph, submit, connect };
}

describe('publishing a verified bound to the Teamwork Graph', () => {
  it('writes one object, after the customer verified, when an administrator has connected the app', async () => {
    const { cust, orgSup, graph, submit, connect } = await ready();
    await connect();
    const sent = await submit(7);
    expect(graph.written).toHaveLength(1);
    const { connectionId, object } = graph.written[0] as (typeof graph.written)[number];
    expect(connectionId).toBe(CONNECTION);
    expect(object.id).toBe(`veil:bound:${orgSup}:${sent.milestoneRef}`);
    expect(object.url).toBe(`https://fake.atlassian.net/browse/${ISSUE}`);
    expect(object.associations).toEqual({
      lastUpdatedAt: object.lastUpdatedAt,
      set: [{ associationType: 'issueIdOrKeys', values: [ISSUE] }],
    });
    expect(object.displayName).toContain('within 7 working days');
    expect(object.displayName).toContain(ISSUE);
    expect(object.createdAt).toBe(new Date(cust.clock.now).toISOString());
    const text = object['atlassian:document'].content.text;
    // The Jira comment's own sentence, so the graph claims what the issue claims and no more.
    expect(text).toContain(cust.platform.jira.comments[0]?.text);
    expect(text).toContain('not a delivery guarantee');
    expect(text).toContain('not production-secure');
    const partner = await cust.store.get<{ signKey: string; sealKey: string }>(K.partner(orgSup));
    expect(text).toContain(fingerprintOf(partner?.signKey ?? '', partner?.sealKey ?? ''));
    expect(text).toContain(sent.milestoneRef);
  });

  it('carries no plan content: no task key, summary, salt or commitment (I-1)', async () => {
    const { graph, submit, connect } = await ready();
    await connect();
    const sent = await submit(7);
    const json = JSON.stringify(graph.written);
    for (const secret of ['SUP-1', 'SUP-2', 'SUP-3', 'secret summary', sent.commitment]) {
      expect(json, secret).not.toContain(secret);
    }
    if (sent.salt !== undefined) expect(json).not.toContain(sent.salt);
  });

  it('writes nothing until an administrator has connected the app, and the proof path is unchanged', async () => {
    const { cust, graph, submit } = await ready();
    await submit(7);
    expect(graph.written).toEqual([]);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(await cust.store.list('proof:')).toHaveLength(1);
    expect(cust.logs.some((l) => l.includes('graph.skipped') && l.includes('not-connected'))).toBe(true);
  });

  it('writes nothing when the build has no graph wired', async () => {
    const { cust, submit, connect } = await ready();
    delete cust.deps.graph;
    await connect();
    await submit(7);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(await cust.store.list('proof:')).toHaveLength(1);
  });

  it('a graph that fails does not undo the proof: stored, noted, and logged', async () => {
    const { cust, graph, submit, connect } = await ready();
    await connect();
    graph.failWith = new Error('graph: setObjects not accepted (success=false rejected=0 fields=)');
    await submit(7);
    expect(await cust.store.list('proof:')).toHaveLength(1);
    expect(cust.platform.jira.comments).toHaveLength(1);
    expect(cust.logs.some((l) => l.includes('graph.publish_failed'))).toBe(true);
  });

  it('a site address that cannot be read skips the write without failing the proof', async () => {
    const { cust, graph, submit, connect } = await ready();
    await connect();
    graph.site = undefined;
    await submit(7);
    expect(graph.written).toEqual([]);
    expect(await cust.store.list('proof:')).toHaveLength(1);
    expect(cust.logs.some((l) => l.includes('graph.skipped') && l.includes('no-site-url'))).toBe(true);
  });

  it('a proof the customer rejects is not published', async () => {
    const { cust, graph, submit, connect } = await ready();
    await connect();
    cust.verdict.ok = false;
    await submit(7);
    expect(graph.written).toEqual([]);
    expect(await cust.store.list('proof:')).toHaveLength(0);
  });

  it('a refreshed date for the same milestone replaces the object: same id, newer sequence number', async () => {
    const { sup, cust, orgSup, graph, submit, connect } = await ready();
    await connect();
    await submit(7);
    cust.clock.now += 1_000;
    sup.clock.now += 1_000;
    await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
    await submit(10);
    expect(graph.written).toHaveLength(2);
    const [first, second] = graph.written.map((w) => w.object);
    expect(second?.id).toBe(first?.id);
    expect(second?.updateSequenceNumber ?? 0).toBeGreaterThan(first?.updateSequenceNumber ?? 0);
    expect(second?.displayName).toContain('within 10 working days');
  });

  it('never logs the object, the connection id or the site address', async () => {
    const { cust, submit, connect } = await ready();
    await connect();
    await submit(7);
    const logs = cust.logs.join('\n');
    expect(logs).toContain('graph.published');
    expect(logs).not.toContain(CONNECTION);
    expect(logs).not.toContain('fake.atlassian.net');
    expect(logs).not.toContain('working days');
  });
});

describe('the connection an administrator makes in Atlassian Administration', () => {
  const cust = makeSite('cust');
  const stored = () => cust.store.get<{ connectionId: string }>(K.graphConnection);

  it('is remembered when created, replaced when updated, and forgotten when it is deleted', async () => {
    expect(
      await onGraphConnectionChange(cust.deps, { action: 'CREATED', connectionId: 'c-1', name: 'Veil' }),
    ).toEqual({
      success: true,
    });
    expect((await stored())?.connectionId).toBe('c-1');
    await onGraphConnectionChange(cust.deps, { action: 'UPDATED', connectionId: 'c-2' });
    expect((await stored())?.connectionId).toBe('c-2');
    await onGraphConnectionChange(cust.deps, { action: 'DELETED', connectionId: 'c-1' }); // not the current one
    expect((await stored())?.connectionId).toBe('c-2');
    expect(await onGraphConnectionChange(cust.deps, { action: 'DELETED', connectionId: 'c-2' })).toEqual({
      success: true,
    });
    expect(await stored()).toBeUndefined();
  });

  it('refuses a request that is not one, and stores nothing', async () => {
    for (const bad of [
      undefined,
      null,
      'CREATED',
      {},
      { action: 'CREATED' },
      { action: 'CREATED', connectionId: '' },
      { action: 'CREATED', connectionId: 'has space' },
      { action: 'CREATED', connectionId: 'x'.repeat(201) },
      { action: 'EXPLODED', connectionId: 'c-3' },
    ]) {
      const res = await onGraphConnectionChange(cust.deps, bad);
      expect(res.success, JSON.stringify(bad)).toBe(false);
    }
    expect(await stored()).toBeUndefined();
  });

  it('keeps no admin-entered configuration: the app has none', async () => {
    await onGraphConnectionChange(cust.deps, {
      action: 'CREATED',
      connectionId: 'c-4',
      configProperties: { apiKey: 'should-never-be-stored' },
    });
    expect(JSON.stringify(await stored())).not.toContain('should-never-be-stored');
  });
});
