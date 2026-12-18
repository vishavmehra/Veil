// P2 process and absence proofs on real Poseidon and real Ed25519 (docs/plans/p2-process-absence-proofs.md). A supplier builds
// a file with `log.processProof`; a customer that pinned the supplier's head, and an auditor holding only its public key, check
// it with `@veil/core` and nothing else. Nothing here crosses between sites: the file is handed over by the owner.
import {
  parseProcessProofFile,
  verifyAbsenceProof,
  verifyProcessProof,
  type Head,
  type Leaf,
  type ProcessDeps,
  type ProcessProofFile,
  type ProcessRule,
} from '@veil/core';
import { hashNode } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { appendToLog, digestOf, headSigOk, leafHashOf } from '../../src/resolvers/log';
import { siteIdentity } from '../../src/state/identity';
import { getPartner } from '../../src/state/partners';
import { call, makeSite, pair, type Site } from './harness';

const APPROVED: ProcessRule = { kind: 'needs-earlier', trigger: 'issue.transitioned', needs: 'approval.added', sameSubject: true };

let counter = 0;
async function log(s: Site, type: Leaf['type'], subject: string): Promise<void> {
  counter++;
  s.clock.now += 1000;
  await appendToLog(s.deps, {
    type,
    subject,
    actorHash: digestOf(`actor:${counter}`),
    sourceAt: s.clock.now,
    sourceId: `chg-${counter}:${type}`,
    digest: digestOf(`fields:${counter}`),
  });
}

// Six events before pairing, so the customer pins a head of size 6; then three more, one of which breaks the rule.
const BEFORE: [Leaf['type'], string][] = [
  ['issue.created', 'ISSUE-7001'],
  ['issue.created', 'ISSUE-7002'],
  ['approval.added', 'ISSUE-7001'],
  ['issue.transitioned', 'ISSUE-7001'],
  ['approval.added', 'ISSUE-7002'],
  ['issue.transitioned', 'ISSUE-7002'],
];
const AFTER: [Leaf['type'], string][] = [
  ['issue.created', 'ISSUE-7003'],
  ['issue.transitioned', 'ISSUE-7003'], // no approval before it
  ['approval.added', 'ISSUE-7003'],
];

async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  for (const [type, subject] of BEFORE) await log(sup, type, subject);
  const { orgA: orgSup } = await pair(sup, cust);
  const pin = (await getPartner(cust.deps, orgSup))?.pinnedHead as Head;
  expect(pin.size).toBe(BEFORE.length); // the premise of every test below
  for (const [type, subject] of AFTER) await log(sup, type, subject);
  return { sup, cust, pin };
}

const fileOf = async (s: Site, req: { from: number; to: number; rule: ProcessRule; size?: number }): Promise<ProcessProofFile> => {
  const res = await call(s, 'log.processProof', req);
  if (!res.ok) throw new Error(`no file: ${res.reason}`);
  return res.file;
};

const asCustomer = (pin: Head): ProcessDeps => ({
  leafHash: leafHashOf,
  hashNode,
  headTrusted: (h) => h.size === pin.size && h.root === pin.root && h.sig === pin.sig,
});
const asAuditor = (signKey: string): ProcessDeps => ({
  leafHash: leafHashOf,
  hashNode,
  headTrusted: (h) => headSigOk(signKey, h),
});

describe('log.processProof', () => {
  it('a customer that pinned the supplier head accepts the file, and the range it asked for is the one it got', async () => {
    const { sup, pin } = await setup();
    const file = await fileOf(sup, { from: 0, to: pin.size, rule: APPROVED, size: pin.size });
    expect(file.proof.head).toEqual(pin);
    expect(verifyProcessProof(file.proof, { ...asCustomer(pin), expect: { from: 0, to: pin.size } })).toEqual({
      ok: true,
      from: 0,
      to: pin.size,
      events: 6,
      matched: 2,
    });
  });

  it('an auditor with only the supplier public key accepts it, and another key or a changed head does not', async () => {
    const { sup } = await setup();
    const file = await fileOf(sup, { from: 0, to: 6, rule: APPROVED });
    expect(verifyProcessProof(file.proof, asAuditor(file.signKey))).toMatchObject({ ok: true, events: 6 });
    const strangerKey = (await siteIdentity(makeSite('stranger').deps)).signKeyHex;
    expect(verifyProcessProof(file.proof, asAuditor(strangerKey))).toEqual({ ok: false, reason: 'untrusted-head' });
    expect(verifyProcessProof({ ...file.proof, head: { ...file.proof.head, size: file.proof.head.size + 1 } }, asAuditor(file.signKey))).toEqual({
      ok: false,
      reason: 'untrusted-head',
    });
  });

  it('survives being saved as a file and read back', async () => {
    const { sup } = await setup();
    const file = await fileOf(sup, { from: 1, to: 5, rule: { kind: 'never', type: 'issue.link' } });
    const back = parseProcessProofFile(JSON.stringify(file, null, 2));
    expect(back).toEqual(file);
    expect(verifyAbsenceProof((back as ProcessProofFile).proof, asAuditor(file.signKey))).toMatchObject({ ok: true, events: 4, matched: 0 });
  });

  it('refuses a rule that is false for the range, names the first event that breaks it, and hands out no file', async () => {
    const { sup } = await setup();
    const res = await call(sup, 'log.processProof', { from: 0, to: 9, rule: APPROVED });
    expect(res).toEqual({ ok: false, reason: 'rule-false', seq: 7 });
    const fine = await call(sup, 'log.processProof', { from: 0, to: 7, rule: APPROVED });
    expect(fine.ok).toBe(true);
  });

  it('an absence that is true is proved, and one that is false is refused', async () => {
    const { sup } = await setup();
    const absent = await fileOf(sup, { from: 0, to: 9, rule: { kind: 'never', type: 'key.rotated' } });
    expect(verifyAbsenceProof(absent.proof, asAuditor(absent.signKey))).toMatchObject({ ok: true, events: 9 });
    expect(await call(sup, 'log.processProof', { from: 0, to: 9, rule: { kind: 'never', type: 'approval.added' } })).toEqual({
      ok: false,
      reason: 'rule-false',
      seq: 2,
    });
  });

  it('a changed event, a changed salt, a dropped event or a moved range in the file all fail', async () => {
    const { sup } = await setup();
    const file = await fileOf(sup, { from: 2, to: 6, rule: APPROVED });
    const auditor = asAuditor(file.signKey);
    const bend = (change: (p: ProcessProofFile['proof']) => ProcessProofFile['proof']) => verifyProcessProof(change(structuredClone(file.proof)), auditor);
    expect(bend((p) => ({ ...p, leaves: p.leaves.map((l, i) => (i === 1 ? { ...l, subject: 'ISSUE-9999' } : l)) }))).toMatchObject({ ok: false, reason: 'not-in-log' });
    expect(bend((p) => ({ ...p, leaves: p.leaves.map((l, i) => (i === 0 ? { ...l, salt: 'f'.repeat(32) } : l)) }))).toMatchObject({ ok: false, reason: 'not-in-log' });
    expect(bend((p) => ({ ...p, leaves: p.leaves.slice(1) }))).toMatchObject({ ok: false, reason: 'bad-range' });
    expect(bend((p) => ({ ...p, from: 3, to: 7 }))).toMatchObject({ ok: false, reason: 'leaf-position' });
    expect(bend((p) => ({ ...p, path: p.path.slice(1) }))).toMatchObject({ ok: false, reason: 'not-in-log' });
  });

  it('shows no event outside the range', async () => {
    const { sup } = await setup();
    const file = await fileOf(sup, { from: 2, to: 4, rule: { kind: 'never', type: 'key.rotated' } });
    const text = JSON.stringify(file);
    for (const subject of ['ISSUE-7002', 'ISSUE-7003']) expect(text).not.toContain(subject);
    expect(text).toContain('ISSUE-7001'); // the range holds the approval and the transition of that issue
  });

  it('refuses a bad range, a range past the log, a bad rule and an unsigned head size, with nothing built', async () => {
    const { sup } = await setup();
    expect(await call(sup, 'log.processProof', { from: 4, to: 4, rule: APPROVED })).toEqual({ ok: false, reason: 'bad-range' });
    expect(await call(sup, 'log.processProof', { from: 0, to: 1000, rule: APPROVED })).toEqual({ ok: false, reason: 'bad-range' });
    expect(await call(sup, 'log.processProof', { from: 0, to: 3, rule: { kind: 'run' } as never })).toEqual({ ok: false, reason: 'bad-rule' });
    expect(await call(sup, 'log.processProof', { from: 0, to: 3, rule: APPROVED, size: 4 })).toEqual({ ok: false, reason: 'bad-range' });
    expect(await call(sup, 'log.processProof', { from: 0, to: 3, rule: APPROVED, size: -2 })).toEqual({ ok: false, reason: 'bad-range' });
  });

  it('is for administrators only, and a refusal comes before anything is read or signed', async () => {
    const { sup } = await setup();
    const before = sup.store.writes.length;
    sup.platform.jira.admin = false;
    await expect(call(sup, 'log.processProof', { from: 0, to: 3, rule: APPROVED })).rejects.toThrow(/administrator/);
    expect(sup.store.keysSince(before)).toEqual([]);
    sup.platform.jira.admin = true;
    expect((await call(sup, 'log.processProof', { from: 0, to: 3, rule: APPROVED })).ok).toBe(true);
  });

  it('only reads: no leaf, head or other value is written, and the logs carry no subject, source id, salt or key', async () => {
    const { sup } = await setup();
    await call(sup, 'log.head', {}); // sign the current head first, so asking for it below has nothing to sign
    const before = sup.store.writes.length;
    const file = await fileOf(sup, { from: 0, to: 9, rule: { kind: 'never', type: 'issue.link' } });
    await call(sup, 'log.processProof', { from: 0, to: 9, rule: APPROVED }); // a refusal too
    expect(sup.store.keysSince(before)).toEqual([]);
    const logs = sup.logs.join('\n');
    for (const l of file.proof.leaves) {
      expect(logs).not.toContain(l.subject);
      expect(logs).not.toContain(l.sourceId);
      expect(logs).not.toContain(l.salt);
    }
    expect(logs).not.toContain(file.signKey);
    expect(logs).toContain('process.proof');
  });
});
