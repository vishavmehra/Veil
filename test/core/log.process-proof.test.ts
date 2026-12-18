// P2 process and absence proofs (docs/plans/p2-process-absence-proofs.md). Structure tests with the toy hash of
// test/helpers; the run on real Poseidon and Ed25519 between two sites is test/backend/process-proof.test.ts.
import { describe, expect, it } from 'vitest';
import { PROCESS_PROOF_MAX_LEAVES } from '../../packages/core/src/config';
import { packLeaf } from '../../packages/core/src/log/leaf';
import {
  buildProcessProof,
  verifyAbsenceProof,
  verifyProcessProof,
  type ProcessDeps,
} from '../../packages/core/src/log/process-proof';
import { evaluateRule, LEAF_TYPES } from '../../packages/core/src/log/process-rules';
import { rootOf } from '../../packages/core/src/log/tree';
import type { Head, Leaf } from '../../packages/core/src/types/log';
import type { ProcessProof, ProcessRule } from '../../packages/core/src/types/process';
import { fakeHashLeaf, fakeHashNode as H } from '../helpers/fake-log-hash';

const LIMIT = 2n ** 248n;
const fakeSha248 = (s: string): bigint => {
  let h = 7n;
  for (const ch of s) h = (h * 1_000_003n + BigInt(ch.codePointAt(0) ?? 0)) % LIMIT;
  return h;
};
const leafHash = (l: Leaf): bigint => fakeHashLeaf(packLeaf(l, fakeSha248));

type Row = [Leaf['type'], string];
// The source clock runs BACKWARDS on purpose: completeness and "earlier" must come from log position, never from time.
const ROWS: Row[] = [
  ['issue.created', 'A'], // 0
  ['issue.created', 'B'], // 1
  ['approval.added', 'A'], // 2
  ['issue.transitioned', 'A'], // 3  approved at 2
  ['issue.estimate', 'B'], // 4
  ['approval.added', 'B'], // 5
  ['issue.transitioned', 'B'], // 6  approved at 5
  ['issue.link', 'C'], // 7
  ['issue.created', 'C'], // 8
  ['issue.transitioned', 'C'], // 9  NOT approved before it
  ['approval.added', 'C'], // 10
  ['snapshot.schedule', 'S1'], // 11
  ['issue.transitioned', 'A'], // 12 approved at 2
  ['key.rotated', 'site'], // 13
];
const N = ROWS.length;
const leaves: Leaf[] = ROWS.map(([type, subject], i) => ({
  seq: i,
  type,
  subject,
  actorHash: String(900_000 + i),
  sourceAt: 1_765_000_000_000 - i * 60_000,
  sourceId: `chg-${i}:${type}`,
  digest: String(10_000 + i * 37),
  salt: (0x1000 + i).toString(16).padStart(32, '0'),
}));
const hashes = leaves.map(leafHash);
const SIG = 'sig:ok';
const head: Head = { org: 'org-a', size: N, root: rootOf(hashes, H).toString(), at: '2026-12-18T10:00:00Z', sig: SIG };
const trusted = (h: Head): boolean => h.sig === SIG;
const deps: ProcessDeps = { leafHash, hashNode: H, headTrusted: trusted };

const APPROVED: ProcessRule = { kind: 'needs-earlier', trigger: 'issue.transitioned', needs: 'approval.added', sameSubject: true };
const build = (from: number, to: number, rule: ProcessRule, h: Head = head) =>
  buildProcessProof({ head: h, leaves, from, to, rule }, deps);
const mustBuild = (from: number, to: number, rule: ProcessRule): ProcessProof => {
  const r = build(from, to, rule);
  if (!r.ok) throw new Error(`could not build: ${r.reason}`);
  return r.proof;
};

describe('evaluateRule', () => {
  it('needs-earlier: reports every trigger it matched, and the first one with nothing earlier', () => {
    expect(evaluateRule(APPROVED, leaves.slice(0, 9))).toEqual({ ok: true, matched: 2 });
    expect(evaluateRule(APPROVED, leaves)).toEqual({ ok: false, seq: 9 });
  });

  it('needs-earlier: only events inside the range count (an approval before the range does not help)', () => {
    expect(evaluateRule(APPROVED, leaves.slice(3, 7))).toEqual({ ok: false, seq: 3 });
  });

  it('needs-earlier: "earlier" is position, so an approval after the event does not satisfy it', () => {
    expect(evaluateRule(APPROVED, [leaves[3] as Leaf, leaves[2] as Leaf])).toEqual({ ok: false, seq: 3 });
  });

  it('needs-earlier: same subject or any subject', () => {
    const anySubject: ProcessRule = { ...APPROVED, sameSubject: false } as ProcessRule;
    expect(evaluateRule(APPROVED, leaves.slice(5, 13))).toEqual({ ok: false, seq: 9 }); // C was never approved first
    expect(evaluateRule(anySubject, leaves.slice(5, 13))).toEqual({ ok: true, matched: 3 }); // B's approval at 5 counts
  });

  it('needs-earlier: no trigger in the range holds trivially, and says matched 0', () => {
    expect(evaluateRule(APPROVED, leaves.slice(7, 9))).toEqual({ ok: true, matched: 0 });
  });

  it('a kind can need itself: the first one has nothing earlier', () => {
    const rule: ProcessRule = { kind: 'needs-earlier', trigger: 'issue.created', needs: 'issue.created', sameSubject: false };
    expect(evaluateRule(rule, leaves)).toEqual({ ok: false, seq: 0 });
  });

  it('never: ok when the kind is absent, else the first position that has it', () => {
    expect(evaluateRule({ kind: 'never', type: 'key.rotated' }, leaves.slice(0, 13))).toEqual({ ok: true, matched: 0 });
    expect(evaluateRule({ kind: 'never', type: 'approval.added' }, leaves)).toEqual({ ok: false, seq: 2 });
    expect(evaluateRule({ kind: 'never', type: 'approval.added' }, leaves.slice(6, 10))).toEqual({ ok: true, matched: 0 });
  });

  it('lists every event kind once', () => {
    expect([...LEAF_TYPES].sort()).toEqual([...new Set(ROWS.map(([t]) => t)), 'transcript.closed'].sort());
  });
});

describe('buildProcessProof', () => {
  it('builds for a rule that holds, and the result verifies', () => {
    const proof = mustBuild(0, 9, APPROVED);
    expect(proof.leaves).toHaveLength(9);
    expect(verifyProcessProof(proof, deps)).toEqual({ ok: true, from: 0, to: 9, events: 9, matched: 2 });
  });

  it('refuses a rule that is false for the range and names the first event that breaks it', () => {
    expect(build(0, N, APPROVED)).toEqual({ ok: false, reason: 'rule-false', seq: 9 });
    expect(build(0, N, { kind: 'never', type: 'key.rotated' })).toEqual({ ok: false, reason: 'rule-false', seq: 13 });
  });

  it('refuses a bad range, a range over the cap, a bad rule, and a log that does not match its head', () => {
    expect(build(5, 5, APPROVED)).toMatchObject({ ok: false, reason: 'bad-range' });
    expect(build(5, N + 1, APPROVED)).toMatchObject({ ok: false, reason: 'bad-range' });
    expect(build(-1, 4, APPROVED)).toMatchObject({ ok: false, reason: 'bad-range' });
    expect(build(0, 4, { kind: 'never', type: 'not.a.kind' as never })).toMatchObject({ ok: false, reason: 'bad-rule' });
    expect(build(0, 4, { kind: 'x' } as never)).toMatchObject({ ok: false, reason: 'bad-rule' });
    expect(build(0, 4, APPROVED, { ...head, root: String(BigInt(head.root) + 1n) })).toMatchObject({ ok: false, reason: 'bad-log' });
    expect(buildProcessProof({ head, leaves: leaves.slice(0, 10), from: 0, to: 4, rule: APPROVED }, deps)).toMatchObject({
      ok: false,
      reason: 'bad-log',
    });
    const big = Array.from({ length: PROCESS_PROOF_MAX_LEAVES + 1 }, (_, i): Leaf => ({ ...(leaves[0] as Leaf), seq: i }));
    const bigHead: Head = { ...head, size: big.length, root: rootOf(big.map(leafHash), H).toString() };
    const tooMany = buildProcessProof(
      { head: bigHead, leaves: big, from: 0, to: big.length, rule: { kind: 'never', type: 'key.rotated' } },
      deps,
    );
    expect(tooMany).toMatchObject({ ok: false, reason: 'too-many-leaves' });
  });

  it('builds the largest allowed range', () => {
    const big = Array.from({ length: PROCESS_PROOF_MAX_LEAVES }, (_, i): Leaf => ({ ...(leaves[0] as Leaf), seq: i }));
    const bigHead: Head = { ...head, size: big.length, root: rootOf(big.map(leafHash), H).toString() };
    const r = buildProcessProof(
      { head: bigHead, leaves: big, from: 0, to: big.length, rule: { kind: 'never', type: 'key.rotated' } },
      deps,
    );
    expect(r.ok && verifyProcessProof(r.proof, { ...deps, headTrusted: trusted })).toMatchObject({ ok: true, events: big.length });
  });
});

describe('verifyProcessProof', () => {
  const good = mustBuild(0, 9, APPROVED);
  const check = (p: unknown, d: ProcessDeps = deps) => verifyProcessProof(p as ProcessProof, d);

  it('accepts every range of the log for which the rule holds (control)', () => {
    let accepted = 0;
    for (let from = 0; from < N; from++)
      for (let to = from + 1; to <= N; to++) {
        const verdict = evaluateRule(APPROVED, leaves.slice(from, to));
        const built = build(from, to, APPROVED);
        expect(built.ok, `[${from},${to})`).toBe(verdict.ok);
        if (built.ok) {
          expect(verifyProcessProof(built.proof, deps), `[${from},${to})`).toMatchObject({ ok: true, from, to });
          accepted++;
        }
      }
    expect(accepted).toBeGreaterThan(20);
  });

  it('rejects a head the verifier does not trust, before anything else is looked at', () => {
    expect(check({ ...good, head: { ...head, sig: 'sig:forged' } })).toEqual({ ok: false, reason: 'untrusted-head' });
  });

  it('rejects a proof made against the wrong root, and a head whose root is not a field element', () => {
    expect(check({ ...good, head: { ...head, root: String(BigInt(head.root) + 1n) } })).toEqual({ ok: false, reason: 'not-in-log' });
    expect(check({ ...good, head: { ...head, root: '0x12' } })).toEqual({ ok: false, reason: 'bad-head' });
  });

  it('rejects every change to any of the eight fields of any leaf in the range (the salt included)', () => {
    const changes: ((l: Leaf) => Partial<Leaf>)[] = [
      (l) => ({ type: l.type === 'key.rotated' ? 'issue.link' : 'key.rotated' }),
      () => ({ subject: 'Z' }),
      () => ({ actorHash: '1' }),
      () => ({ sourceAt: 1 }),
      () => ({ sourceId: 'x' }),
      () => ({ digest: '12345' }),
      () => ({ salt: 'f'.repeat(32) }),
    ];
    for (let at = 0; at < good.leaves.length; at++)
      for (const change of changes) {
        const bent = good.leaves.map((l, i) => (i === at ? { ...l, ...change(l) } : l));
        const res = check({ ...good, leaves: bent });
        expect(res.ok, `${at} ${change.toString()}`).toBe(false);
      }
  });

  it('cannot skip a leaf: dropping one, with or without renumbering, is refused', () => {
    // The dishonest supplier hides the event at 9 (the one that breaks the rule) from a range that must contain it.
    const full = { ...mustBuild(0, 9, { kind: 'never', type: 'key.rotated' }), rule: APPROVED, to: 10 };
    // 1. Claim [0,10) but hand over nine leaves.
    expect(check({ ...full, leaves: leaves.slice(0, 9) })).toEqual({ ok: false, reason: 'bad-range' });
    // 2. Hand over ten leaves with the violating one removed and the rest closed up: positions no longer line up.
    expect(check({ ...full, leaves: [...leaves.slice(0, 9).slice(0, 8), leaves[10] as Leaf, leaves[11] as Leaf] })).toEqual({
      ok: false,
      reason: 'leaf-position',
    });
    // 3. Same, renumbering the later leaves so positions line up: their hashes (which cover seq) no longer match the log.
    const renumbered = [...leaves.slice(0, 8), { ...(leaves[10] as Leaf), seq: 8 }, { ...(leaves[11] as Leaf), seq: 9 }];
    expect(check({ ...full, leaves: renumbered })).toEqual({ ok: false, reason: 'not-in-log' });
  });

  it('cannot reorder or duplicate leaves', () => {
    expect(check({ ...good, leaves: [...good.leaves].reverse() })).toMatchObject({ ok: false, reason: 'leaf-position' });
    expect(check({ ...good, leaves: [...good.leaves.slice(0, 8), good.leaves[7]] })).toMatchObject({ ok: false, reason: 'leaf-position' });
  });

  it('rejects a range that is not the one it claims: moved, widened, or past the end of the log', () => {
    expect(check({ ...good, from: 1, to: 10 })).toMatchObject({ ok: false, reason: 'leaf-position' });
    expect(check({ ...good, to: 10 })).toEqual({ ok: false, reason: 'bad-range' });
    const tail = mustBuild(10, N, { kind: 'never', type: 'issue.link' });
    expect(check({ ...tail, to: N + 1, leaves: [...tail.leaves, tail.leaves[0]] })).toEqual({ ok: false, reason: 'bad-range' });
    expect(check({ ...good, from: 5, to: 5, leaves: [] })).toEqual({ ok: false, reason: 'bad-range' });
  });

  it('rejects a path with an element changed, dropped or added, or not in canonical form', () => {
    expect(check({ ...good, path: good.path.map((p, i) => (i === 0 ? String(BigInt(p) + 1n) : p)) })).toEqual({ ok: false, reason: 'not-in-log' });
    expect(check({ ...good, path: good.path.slice(1) })).toEqual({ ok: false, reason: 'not-in-log' });
    expect(check({ ...good, path: [...good.path, '3'] })).toEqual({ ok: false, reason: 'not-in-log' });
    expect(check({ ...good, path: good.path.map((p, i) => (i === 0 ? `0${p}` : p)) })).toEqual({ ok: false, reason: 'not-in-log' });
  });

  it('rejects a rule that is false for what the range holds, and says where', () => {
    const wide = mustBuild(0, N, { kind: 'never', type: 'transcript.closed' }); // genuine leaves; only the rule is swapped below
    expect(check({ ...wide, rule: APPROVED })).toEqual({ ok: false, reason: 'rule-false', seq: 9 });
    expect(check({ ...wide, rule: { kind: 'never', type: 'key.rotated' } })).toEqual({ ok: false, reason: 'rule-false', seq: 13 });
  });

  it('rejects a leaf that cannot be hashed, a malformed rule, and a wrong version', () => {
    expect(check({ ...good, leaves: good.leaves.map((l, i) => (i === 3 ? { ...l, digest: '1.5' } : l)) })).toEqual({ ok: false, reason: 'bad-leaf' });
    expect(check({ ...good, rule: { kind: 'never', type: 'nope' } })).toEqual({ ok: false, reason: 'malformed' });
    expect(check({ ...good, rule: { kind: 'needs-earlier', trigger: 'issue.created', needs: 'issue.created' } })).toEqual({ ok: false, reason: 'malformed' });
    expect(check({ ...good, v: 2 })).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses more events than the cap, before hashing any of them', () => {
    let hashed = 0;
    const counting: ProcessDeps = { ...deps, leafHash: (l) => (hashed++, leafHash(l)) };
    const big = Array.from({ length: PROCESS_PROOF_MAX_LEAVES + 1 }, (_, i) => ({ ...(leaves[0] as Leaf), seq: i }));
    const res = verifyProcessProof(
      { ...good, from: 0, to: big.length, leaves: big, head: { ...head, size: big.length } },
      counting,
    );
    expect(res).toEqual({ ok: false, reason: 'too-many-leaves' });
    expect(hashed).toBe(0);
  });

  it('insists on the range the verifier expects, so no event since its last look can be left out', () => {
    expect(check(good, { ...deps, expect: { from: 0, to: 9 } })).toMatchObject({ ok: true });
    expect(check(good, { ...deps, expect: { from: 0 } })).toMatchObject({ ok: true });
    expect(check(good, { ...deps, expect: { from: 2 } })).toEqual({ ok: false, reason: 'range-not-expected' });
    expect(check(good, { ...deps, expect: { to: N } })).toEqual({ ok: false, reason: 'range-not-expected' });
  });

  it('never uses the source clock: the log above runs backwards in time and every verdict is by position', () => {
    expect(leaves.every((l, i) => i === 0 || l.sourceAt < (leaves[i - 1] as Leaf).sourceAt)).toBe(true);
    expect(check(good)).toMatchObject({ ok: true });
    const rewritten = leaves.map((l) => ({ ...l, sourceAt: 5 }));
    expect(evaluateRule(APPROVED, rewritten.slice(0, 9))).toEqual(evaluateRule(APPROVED, leaves.slice(0, 9)));
  });

  it('does not throw on garbage', () => {
    for (const junk of [null, undefined, 1, 'x', [], {}, { v: 1 }, { ...good, leaves: null }, { ...good, leaves: [null] }, { ...good, head: null }, { ...good, path: null }, { ...good, path: [1] }]) {
      const res = check(junk);
      expect(res.ok).toBe(false);
    }
  });

  it('shows nothing of the events outside the range: no subject, source id, salt or fingerprint of any of them', () => {
    const text = JSON.stringify(mustBuild(3, 7, { kind: 'never', type: 'key.rotated' }));
    for (const l of leaves.filter((x) => x.seq < 3 || x.seq >= 7)) {
      expect(text).not.toContain(l.sourceId);
      expect(text).not.toContain(l.salt);
      expect(text).not.toContain(`"actorHash":"${l.actorHash}"`);
    }
    for (const l of leaves.slice(3, 7)) expect(text).toContain(l.salt); // and all of those in the range are there, in full
  });
});

describe('verifyAbsenceProof', () => {
  const absent = mustBuild(0, 13, { kind: 'never', type: 'key.rotated' });

  it('accepts a range with no event of the kind, and says the range was opened in full', () => {
    expect(verifyAbsenceProof(absent, deps)).toEqual({ ok: true, from: 0, to: 13, events: 13, matched: 0 });
  });

  it('rejects a proof whose rule is not an absence rule', () => {
    expect(verifyAbsenceProof(mustBuild(0, 9, APPROVED), deps)).toEqual({ ok: false, reason: 'not-absence' });
  });

  it('rejects the range that does contain the kind, and every failure of the process check', () => {
    const lying: ProcessProof = { ...mustBuild(10, N, { kind: 'never', type: 'issue.link' }), rule: { kind: 'never', type: 'key.rotated' } };
    expect(verifyAbsenceProof(lying, deps)).toEqual({ ok: false, reason: 'rule-false', seq: 13 });
    expect(verifyAbsenceProof({ ...absent, head: { ...head, sig: 'sig:forged' } }, deps)).toEqual({ ok: false, reason: 'untrusted-head' });
    expect(verifyAbsenceProof(null as never, deps)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('a range that leaves the kind out by leaving the event out of the range is a different range, not a lie', () => {
    // [0,13) has no key.rotated; the event is at 13. A verifier that expects up to the head's size is not fooled.
    expect(verifyAbsenceProof(absent, { ...deps, expect: { to: N } })).toEqual({ ok: false, reason: 'range-not-expected' });
  });
});
