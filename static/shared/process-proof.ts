// The Veil page's process record (P2, docs/plans/p2-process-absence-proofs.md): the form becomes a rule, a refusal becomes a
// sentence, and the file the backend built is checked in this browser, with this site's own public key, before it is offered.
// The check is `verifyProcessProof` from @veil/core, the same function a verifier outside Veil calls. All words come from copy.ts.
import {
  PROCESS_PROOF_MAX_LEAVES,
  canonicalJson,
  headSigningFields,
  packLeaf,
  verifyProcessProof,
  type Head,
  type Leaf,
  type LeafType,
  type ProcessCheck,
  type ProcessRejection,
  type ProcessProofFile,
  type ProcessRule,
  type ResolverResponse,
} from '@veil/core';
import { hashNode, hashPackedLeaf, sha248, unhex, utf8, verify } from '@veil/crypto';
import { t } from './copy';

export interface RuleForm {
  kind: ProcessRule['kind'];
  trigger: LeafType;
  needs: LeafType;
  sameSubject: boolean;
  type: LeafType;
}

/** The example of the design note: every move to another status has an earlier approval about the same item. */
export const DEFAULT_RULE_FORM: RuleForm = {
  kind: 'needs-earlier',
  trigger: 'issue.transitioned',
  needs: 'approval.added',
  sameSubject: true,
  type: 'key.rotated',
};

export const ruleFromForm = (f: RuleForm): ProcessRule =>
  f.kind === 'never'
    ? { kind: 'never', type: f.type }
    : { kind: 'needs-earlier', trigger: f.trigger, needs: f.needs, sameSubject: f.sameSubject };

/** The name of an event kind, as the owner reads it. */
export const typeText = (type: LeafType): string => t(`tx.process.type.${type}`);

export function ruleSentence(rule: ProcessRule): string {
  return rule.kind === 'never'
    ? t('tx.process.sentence.never', { type: typeText(rule.type) })
    : t(rule.sameSubject ? 'tx.process.sentence.needs.same' : 'tx.process.sentence.needs.any', {
        trigger: typeText(rule.trigger),
        needs: typeText(rule.needs),
      });
}

const WHOLE = /^\d{1,15}$/;

/**
 * "First" and "last" event number as the owner types them (both counted, from 0) become the half-open range the file uses.
 * Nothing if either is not a whole number, the first is after the last, or the last is past the end of a history of `size`.
 */
export function rangeFromForm(first: string, last: string, size: number): { from: number; to: number } | undefined {
  const a = first.trim();
  const b = last.trim();
  if (!WHOLE.test(a) || !WHOLE.test(b)) return undefined;
  const from = Number(a);
  const to = Number(b) + 1;
  return from < to && to <= size ? { from, to } : undefined;
}

type Refusal = Extract<ResolverResponse<'log.processProof'>, { ok: false }>;

/** Why no file was made, in words. The owner is the only reader: the reply names an event of the owner's own history. */
export function refusalSentence(res: Pick<Refusal, 'reason' | 'seq'>): string {
  switch (res.reason) {
    case 'rule-false':
      return t('tx.process.bad.rule', { seq: res.seq ?? '?' });
    case 'bad-range':
      return t('tx.process.bad.range');
    case 'too-many-leaves':
      return t('tx.process.bad.toomany', { max: PROCESS_PROOF_MAX_LEAVES });
    case 'bad-log':
      return t('tx.process.bad.log');
    case 'bad-rule':
      return t('tx.process.bad.other');
    default: {
      const unreachable: never = res.reason;
      return String(unreachable);
    }
  }
}

const leafHash = (leaf: Leaf): bigint => hashPackedLeaf(packLeaf(leaf, sha248));

/** True if `head.sig` is this site's signature over the head's signed fields. Never throws. */
function headSignedBy(signKey: string, head: Head): boolean {
  try {
    return verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKey));
  } catch {
    return false;
  }
}

/** The file is trusted only if the head in it was signed by the key in it, and that key is this site's own (the backend sent both). */
export const checkFile = (file: ProcessProofFile): ProcessCheck =>
  verifyProcessProof(file.proof, { leafHash, hashNode, headTrusted: (h) => headSignedBy(file.signKey, h) });

function whyText(reason: ProcessRejection): string {
  switch (reason) {
    case 'untrusted-head':
    case 'bad-head':
      return t('tx.process.why.head');
    case 'rule-false':
      return t('tx.process.why.rule');
    case 'bad-range':
    case 'range-not-expected':
    case 'too-many-leaves':
    case 'leaf-position':
    case 'bad-leaf':
    case 'not-in-log':
      return t('tx.process.why.log');
    case 'malformed':
    case 'not-absence':
      return t('tx.process.why.file');
    default: {
      const unreachable: never = reason;
      return String(unreachable);
    }
  }
}

/** What the owner is told about the check. A rule that held for no event says so: it is true and it is not much. */
export function checkSentence(check: ProcessCheck): string {
  if (!check.ok) return t('tx.process.checked.failed', { why: whyText(check.reason) });
  return check.matched === 0 ? t('tx.process.checked.none') : t('tx.process.checked');
}

export const fileText = (file: ProcessProofFile): string => JSON.stringify(file, null, 2);

/** The source's clock as ISO text. Not the browser's locale: the same file reads the same on every machine. */
export const sourceTime = (ms: number): string => new Date(ms).toISOString();
