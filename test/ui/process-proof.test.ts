// The Veil page's process record (P2): the form becomes a rule, a refusal becomes a sentence, and a file is checked in the
// browser with this site's own key before it is offered. The checks run on real Poseidon and Ed25519.
import {
  buildProcessProof,
  canonicalJson,
  headSigningFields,
  packLeaf,
  rootOf,
  type Head,
  type Leaf,
  type ProcessProofFile,
} from '@veil/core';
import { generateSigningKey, hashLeaf, hashNode, hex, sha248, sign, utf8 } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { COPY } from '../../static/shared/copy';
import {
  DEFAULT_RULE_FORM,
  checkFile,
  checkSentence,
  fileText,
  rangeFromForm,
  refusalSentence,
  ruleFromForm,
  ruleSentence,
  sourceTime,
} from '../../static/shared/process-proof';

const leafHash = (l: Leaf): bigint => hashLeaf(packLeaf(l, sha248));

const rows: [Leaf['type'], string][] = [
  ['issue.created', '501'],
  ['approval.added', '501'],
  ['issue.transitioned', '501'],
  ['issue.created', '502'],
  ['approval.added', '502'],
  ['issue.transitioned', '502'],
];
const leaves: Leaf[] = rows.map(([type, subject], i) => ({
  seq: i,
  type,
  subject,
  actorHash: String(7_000 + i),
  sourceAt: 1_765_000_000_000 + i * 1000,
  sourceId: `chg-${i}:${type}`,
  digest: String(31_000 + i),
  salt: (0xabc0 + i).toString(16).padStart(32, '0'),
}));

function makeFile(from: number, to: number, key = generateSigningKey()): ProcessProofFile {
  const root = rootOf(leaves.map(leafHash), hashNode).toString();
  const unsigned = { org: 'org-sup', size: leaves.length, root, at: '2026-12-18T10:00:00Z' };
  const head: Head = { ...unsigned, sig: hex(sign(utf8(canonicalJson(headSigningFields({ ...unsigned, sig: '' }))), key.secretKey)) };
  const built = buildProcessProof(
    { head, leaves, from, to, rule: { kind: 'needs-earlier', trigger: 'issue.transitioned', needs: 'approval.added', sameSubject: true } },
    { leafHash, hashNode },
  );
  if (!built.ok) throw new Error(built.reason);
  return { v: 1, signKey: hex(key.publicKey), proof: built.proof };
}

describe('the form becomes a rule', () => {
  it('builds each rule kind from the form, and nothing else', () => {
    expect(ruleFromForm(DEFAULT_RULE_FORM)).toEqual({ kind: 'needs-earlier', trigger: 'issue.transitioned', needs: 'approval.added', sameSubject: true });
    expect(ruleFromForm({ ...DEFAULT_RULE_FORM, kind: 'never', type: 'issue.link' })).toEqual({ kind: 'never', type: 'issue.link' });
  });

  it('says each rule in a sentence that names both kinds, and "the same item" only when it applies', () => {
    expect(ruleSentence(ruleFromForm(DEFAULT_RULE_FORM))).toBe('Every "Issue moved to another status" event has an earlier "Approval added" event about the same item.');
    expect(ruleSentence({ kind: 'needs-earlier', trigger: 'issue.link', needs: 'issue.created', sameSubject: false })).not.toContain('same item');
    expect(ruleSentence({ kind: 'never', type: 'key.rotated' })).toBe('There is no "Signing key changed" event.');
  });

  it('turns the first and last event number into a half-open range inside the log, or nothing', () => {
    expect(rangeFromForm('2', '5', 10)).toEqual({ from: 2, to: 6 });
    expect(rangeFromForm(' 0 ', '0', 1)).toEqual({ from: 0, to: 1 });
    for (const [a, b] of [['', '3'], ['1', ''], ['x', '3'], ['1.5', '3'], ['-1', 3], ['4', '3'], ['0', '10'], ['0', '1e1']] as const) {
      expect(rangeFromForm(a, String(b), 10), `${a}..${b}`).toBeUndefined();
    }
  });
});

describe('what the owner is told when no file is made', () => {
  it('names the event that breaks the rule, and says no file was made', () => {
    expect(refusalSentence({ reason: 'rule-false', seq: 7 })).toBe('This rule does not hold for this stretch: event 7 breaks it. No file was made.');
  });

  it('has a sentence for every reason, and never shows a code', () => {
    for (const reason of ['bad-range', 'too-many-leaves', 'bad-rule', 'bad-log', 'rule-false'] as const) {
      const text = refusalSentence({ reason, seq: 3 });
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toContain(reason);
    }
  });
});

describe('checkFile: the file is checked here, with this site key, before it is offered', () => {
  it('passes a genuine file and counts the events the rule was about', () => {
    expect(checkFile(makeFile(0, 6))).toEqual({ ok: true, from: 0, to: 6, events: 6, matched: 2 });
  });

  it('fails a file made against another key, a changed event, a changed head size or a dropped event', () => {
    const file = makeFile(1, 4);
    const other = generateSigningKey();
    expect(checkFile({ ...file, signKey: hex(other.publicKey) })).toMatchObject({ ok: false, reason: 'untrusted-head' });
    const leaf1 = file.proof.leaves[1] as Leaf;
    expect(checkFile({ ...file, proof: { ...file.proof, leaves: [file.proof.leaves[0] as Leaf, { ...leaf1, subject: '999' }, file.proof.leaves[2] as Leaf] } })).toMatchObject({
      ok: false,
      reason: 'not-in-log',
    });
    expect(checkFile({ ...file, proof: { ...file.proof, head: { ...file.proof.head, size: 7 } } })).toMatchObject({ ok: false, reason: 'untrusted-head' });
    expect(checkFile({ ...file, proof: { ...file.proof, leaves: file.proof.leaves.slice(1) } })).toMatchObject({ ok: false, reason: 'bad-range' });
  });

  it('does not throw on a key that is not hex', () => {
    expect(checkFile({ ...makeFile(0, 6), signKey: 'not hex' })).toMatchObject({ ok: false });
  });

  it('says a rule that held with no event it was about held trivially, so the owner is not told more than is true', () => {
    const trivial = checkFile(makeFile(3, 4));
    expect(trivial).toMatchObject({ ok: true, matched: 0 });
    expect(checkSentence(trivial)).toBe(COPY['tx.process.checked.none']);
    expect(checkSentence(checkFile(makeFile(0, 6)))).toBe(COPY['tx.process.checked']);
  });

  it('says why a failed check failed, in words', () => {
    const failed = checkFile({ ...makeFile(0, 6), signKey: hex(generateSigningKey().publicKey) });
    const text = checkSentence(failed);
    expect(text).toContain('not offered');
    expect(text).not.toContain('untrusted-head');
  });
});

describe('the file the owner saves', () => {
  it('is exactly the file that was checked and previewed, as text a verifier can read back', () => {
    const file = makeFile(0, 3);
    expect(JSON.parse(fileText(file))).toEqual(file);
  });

  it('writes a source time as ISO text, never through the local clock settings', () => {
    expect(sourceTime(1_765_000_000_000)).toBe('2025-12-06T05:46:40.000Z');
  });
});
