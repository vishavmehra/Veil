// The rules a process or absence proof can check, and how a verifier evaluates them (P2,
// docs/plans/p2-process-absence-proofs.md §4). A rule is data; evaluation reads only `type`, `subject` and position. It never
// reads `sourceAt`: completeness and order come from leaf positions (D-13), not from the source's clock.
import type { Leaf } from '../types/log';
import type { LeafType, ProcessRule } from '../types/process';

// Exhaustive by construction: a new `Leaf['type']` that is not listed here is a compile error.
const LEAF_TYPE_TABLE: Record<LeafType, true> = {
  'issue.created': true,
  'issue.transitioned': true,
  'issue.estimate': true,
  'issue.link': true,
  'approval.added': true,
  'snapshot.schedule': true,
  'key.rotated': true,
  'transcript.closed': true,
};

/** Every kind of log event, in the order of `Leaf['type']`. */
export const LEAF_TYPES: readonly LeafType[] = Object.freeze(Object.keys(LEAF_TYPE_TABLE) as LeafType[]);

export const isLeafType = (v: unknown): v is LeafType => typeof v === 'string' && Object.hasOwn(LEAF_TYPE_TABLE, v);

/** True for exactly the shapes of `ProcessRule`; anything else (extra kinds, missing fields, wrong types) is not a rule. */
export function isProcessRule(v: unknown): v is ProcessRule {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  if (r['kind'] === 'never') return isLeafType(r['type']);
  return (
    r['kind'] === 'needs-earlier' &&
    isLeafType(r['trigger']) &&
    isLeafType(r['needs']) &&
    typeof r['sameSubject'] === 'boolean'
  );
}

/** `matched` is how many events the rule was about: 0 means it held because nothing in the range was of the kind it cares about. */
export type RuleCheck = { ok: true; matched: number } | { ok: false; seq: number };

/**
 * Evaluates `rule` over `leaves`, which must be the contiguous leaves of one range in position order. On a failure, `seq` is
 * the position of the first event that breaks the rule. Only events in `leaves` exist for the rule: an event before the range
 * does not count as "earlier".
 */
export function evaluateRule(rule: ProcessRule, leaves: readonly Leaf[]): RuleCheck {
  if (rule.kind === 'never') {
    const first = leaves.find((l) => l.type === rule.type);
    return first === undefined ? { ok: true, matched: 0 } : { ok: false, seq: first.seq };
  }
  const subjectsSeen = new Map<LeafType, Set<string>>(); // kind -> subjects with an event of that kind so far
  let matched = 0;
  for (const leaf of leaves) {
    if (leaf.type === rule.trigger) {
      matched++;
      const earlier = subjectsSeen.get(rule.needs);
      const met = earlier !== undefined && (!rule.sameSubject || earlier.has(leaf.subject));
      if (!met) return { ok: false, seq: leaf.seq };
    }
    const subjects = subjectsSeen.get(leaf.type) ?? new Set<string>();
    subjects.add(leaf.subject);
    subjectsSeen.set(leaf.type, subjects);
  }
  return { ok: true, matched };
}
