// Security review p1, proof bodies from another company. The proof's own id is chosen by the sender and becomes part of a
// storage key (`proof:<id>`, not scoped to the sender), the Inspector row's reference and the key a two-hop forward is
// looked up by. A sender's own browser always sends a ULID (`schedule.submit` makes it), so anything else is not one of
// ours: it is refused before anything else runs, for the proof and for the sub-supplier proof inside it.
import { describe, expect, it } from 'vitest';
import type { BoundProof } from '@veil/core';
import { K } from '../../src/state/keys';
import { siteIdentity } from '../../src/state/identity';
import { asWireProof, handleProof, type WireBoundProof } from '../../src/resolvers/proof';
import { readSealedBody } from '../../src/transport/body';
import { call, makeSite, pair } from './harness';

const CIRCUIT_ID = 'c'.repeat(64);
const ISSUE = 'CUST-7';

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

/** A real proof body S sent C, which C refused (its verifier said no), so a changed copy can be offered to it. */
async function realBody() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup } = await pair(sup, cust);
  sup.platform.jira.issues.set('SUP-3', { key: 'SUP-3', summary: 's', resolved: false, remainingSeconds: 2 * 8 * 3600, blockedBy: [], blocks: [] });
  sup.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  cust.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: ISSUE, milestoneRef: 'SUP-3' });
  cust.deps.verifyGroth16 = async () => false;
  const snap = await call(sup, 'schedule.snapshot', { milestone: 'SUP-3' });
  const { inclusion } = await call(sup, 'schedule.commit', { snapshotId: snap.snapshotId });
  const stored = await sup.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
  await call(sup, 'schedule.submit', {
    partner: (await siteIdentity(cust.deps)).org,
    proof: browserProof(stored?.commitment ?? '', snap.milestoneRef, snap.milestoneIdx, 3, inclusion.seq),
  });
  const me = await siteIdentity(cust.deps);
  const [sent] = sup.platform.http.sent
    .filter((r) => r.url === cust.url && r.body !== undefined)
    .map((r) => JSON.parse(r.body as string) as { type: string; body: string })
    .filter((env) => env.type === 'proof');
  if (sent === undefined) throw new Error('the supplier sent nothing');
  const wire = (readSealedBody(sent, me) as { proof: WireBoundProof }).proof;
  cust.deps.verifyGroth16 = async () => true;
  return { cust, orgSup, wire };
}

describe('a proof body carries a ULID as its id', () => {
  it('the untouched body is accepted (so each refusal below is about the id alone)', async () => {
    const { cust, orgSup, wire } = await realBody();
    expect(await handleProof(cust.deps, orgSup, wire)).toBe(true);
    expect(await cust.store.list('proof:')).toHaveLength(1);
  });

  it.each([
    ['path-like', '../../other'],
    ['a key of its own', 'proof:other'],
    ['a prefix of something else', 'ticket:ACME-12'],
    ['not base32', 'u'.repeat(26)],
    ['too long', '0'.repeat(41)],
    ['empty', ''],
  ])('refuses an id that is %s: nothing is stored, nothing is noted', async (_name, id) => {
    const { cust, orgSup, wire } = await realBody();
    expect(await handleProof(cust.deps, orgSup, { ...wire, id })).toBe(false);
    expect(await cust.store.list('proof:')).toHaveLength(0);
    expect(cust.platform.jira.comments).toHaveLength(0);
  });

  it('the proof inside a two-hop body is held to the same rule', async () => {
    const { wire } = await realBody();
    const inner = { proof: wire, signKey: 'a'.repeat(64) };
    expect(asWireProof({ ...wire, upstream: inner })).toBeDefined();
    expect(asWireProof({ ...wire, upstream: { ...inner, proof: { ...wire, id: 'proof:other' } } })).toBeUndefined();
  });
});
