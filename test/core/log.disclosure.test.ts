// P1 single-event disclosure (roadmap §2.2 item 2): one leaf, its salt and its inclusion path, checked against a head the
// verifier already trusts. Structure tests with the toy hash of test/helpers; the real Poseidon run is in
// test/backend/disclosure.test.ts.
import { describe, expect, it } from 'vitest';
import { checkLeafDisclosure, type LeafDisclosure } from '../../packages/core/src/log/disclosure';
import { packLeaf } from '../../packages/core/src/log/leaf';
import { proveInclusion } from '../../packages/core/src/log/proofs';
import { rootOf } from '../../packages/core/src/log/tree';
import type { Head, Leaf } from '../../packages/core/src/types/log';
import { fakeHashLeaf, fakeHashNode as H } from '../helpers/fake-log-hash';

const LIMIT = 2n ** 248n;
const fakeSha248 = (s: string): bigint => {
  let h = 7n;
  for (const ch of s) h = (h * 1_000_003n + BigInt(ch.codePointAt(0) ?? 0)) % LIMIT;
  return h;
};
const leafHash = (l: Leaf): bigint => fakeHashLeaf(packLeaf(l, fakeSha248));

const N = 11;
const leaves: Leaf[] = Array.from({ length: N }, (_, i) => ({
  seq: i,
  type: i % 2 === 0 ? 'issue.transitioned' : 'issue.estimate',
  subject: `SUBJECT-${i}`,
  actorHash: String(900_000 + i),
  sourceAt: 1_765_000_000_000 + i * 60_000,
  sourceId: `chg-${i}`,
  digest: String(10_000 + i * 37),
  salt: (0x1000 + i).toString(16).padStart(32, '0'),
}));
const hashes = leaves.map(leafHash);

const SIG = 'sig:ok';
const head: Head = { org: 'org-a', size: N, root: rootOf(hashes, H).toString(), at: '2026-12-17T10:00:00Z', sig: SIG };
const trusted = (h: Head): boolean => h.sig === SIG;
const deps = { leafHash, hashNode: H, headTrusted: trusted };

const disclose = (seq: number): LeafDisclosure => ({
  v: 1,
  head,
  leaf: leaves[seq] as Leaf,
  inclusion: proveInclusion(hashes, seq, N, H),
});

describe('checkLeafDisclosure', () => {
  it('accepts a genuine disclosure of every leaf in the log (control)', () => {
    for (let i = 0; i < N; i++) expect(checkLeafDisclosure(disclose(i), deps), `leaf ${i}`).toEqual({ ok: true });
  });

  it('rejects a head the verifier does not trust, before anything else is looked at', () => {
    const d = disclose(3);
    expect(checkLeafDisclosure({ ...d, head: { ...head, sig: 'sig:forged' } }, deps)).toEqual({
      ok: false,
      reason: 'untrusted-head',
    });
  });

  it('rejects a changed value in any of the eight leaf fields (the salt included)', () => {
    const d = disclose(4);
    const changes: Partial<Leaf>[] = [
      { type: 'issue.created' },
      { subject: 'SUBJECT-other' },
      { actorHash: '1' },
      { sourceAt: d.leaf.sourceAt + 1 },
      { sourceId: 'chg-other' },
      { digest: '12345' },
      { salt: 'f'.repeat(32) },
    ];
    for (const change of changes) {
      const res = checkLeafDisclosure({ ...d, leaf: { ...d.leaf, ...change } }, deps);
      expect(res, JSON.stringify(change)).toEqual({ ok: false, reason: 'leaf-not-in-log' });
    }
  });

  it('rejects a leaf that claims another position than its proof (seq is part of the leaf)', () => {
    const d = disclose(4);
    expect(checkLeafDisclosure({ ...d, leaf: { ...d.leaf, seq: 5 } }, deps)).toEqual({
      ok: false,
      reason: 'inclusion-mismatch',
    });
    expect(checkLeafDisclosure({ ...d, inclusion: { ...d.inclusion, seq: 5 } }, deps)).toEqual({
      ok: false,
      reason: 'inclusion-mismatch',
    });
  });

  it('rejects a proof made for a different size than the head covers (the verifier must compare them)', () => {
    const d = disclose(4);
    // Sizes 9 to 16 give leaf 4 the same path shape; only the size comparison tells them apart.
    expect(checkLeafDisclosure({ ...d, inclusion: { ...d.inclusion, size: N - 1 } }, deps)).toEqual({
      ok: false,
      reason: 'inclusion-mismatch',
    });
    expect(checkLeafDisclosure({ ...d, head: { ...head, size: N + 1 } }, deps)).toEqual({
      ok: false,
      reason: 'inclusion-mismatch',
    });
  });

  it('rejects any changed or missing element of the path, and a path from another leaf', () => {
    const d = disclose(6);
    d.inclusion.path.forEach((p, i) => {
      const path = d.inclusion.path.slice();
      path[i] = (BigInt(p) + 1n).toString();
      expect(checkLeafDisclosure({ ...d, inclusion: { ...d.inclusion, path } }, deps), `path[${i}]`).toEqual({
        ok: false,
        reason: 'leaf-not-in-log',
      });
    });
    expect(checkLeafDisclosure({ ...d, inclusion: { ...d.inclusion, path: [] } }, deps).ok).toBe(false);
    expect(checkLeafDisclosure({ ...d, inclusion: { ...disclose(7).inclusion, seq: 6 } }, deps).ok).toBe(false);
  });

  it('rejects a head whose root has changed, even when the head is otherwise trusted', () => {
    const d = disclose(2);
    const other = { ...head, root: (BigInt(head.root) + 1n).toString() };
    expect(checkLeafDisclosure({ ...d, head: other }, deps)).toEqual({ ok: false, reason: 'leaf-not-in-log' });
    expect(checkLeafDisclosure({ ...d, head: { ...head, root: '0x10' } }, deps)).toEqual({
      ok: false,
      reason: 'bad-head',
    });
  });

  it('rejects a leaf that cannot be packed, without throwing', () => {
    const d = disclose(2);
    const bad = [
      { ...d.leaf, digest: '007' }, // not a canonical decimal
      { ...d.leaf, sourceAt: -1 },
      { ...d.leaf, sourceAt: 1.5 },
    ];
    for (const leaf of bad) {
      expect(checkLeafDisclosure({ ...d, leaf }, deps)).toEqual({
        ok: false,
        reason: 'bad-leaf',
      });
    }
  });

  it('does not throw on a path element that is not a string, or a leaf hash function that throws', () => {
    const d = disclose(1);
    expect(checkLeafDisclosure({ ...d, inclusion: { ...d.inclusion, path: [1 as unknown as string] } }, deps).ok).toBe(
      false,
    );
    const boom = { ...deps, leafHash: (): bigint => { throw new Error('boom'); } };
    expect(checkLeafDisclosure(d, boom)).toEqual({ ok: false, reason: 'bad-leaf' });
  });

  it('reveals one event only: the disclosure carries no other leaf field, and only hashes of the rest', () => {
    const d = disclose(5);
    const text = JSON.stringify(d);
    for (const other of leaves.filter((l) => l.seq !== 5)) {
      expect(text).not.toContain(other.subject);
      expect(text).not.toContain(other.sourceId);
      expect(text).not.toContain(other.salt);
    }
    expect(text).toContain((leaves[5] as Leaf).subject);
    // The path holds one hash per level, never a leaf.
    expect(d.inclusion.path.length).toBeLessThanOrEqual(Math.ceil(Math.log2(N)));
  });
});
