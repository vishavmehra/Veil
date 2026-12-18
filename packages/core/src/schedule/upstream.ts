// Two hops (roadmap §2.2 #7, design-doc §12.4, D-20). A supplier's plan can contain a task that waits on a sub-supplier.
// The sub-supplier proves its own bound to the supplier (the ordinary flow); the supplier then uses that bound as the
// duration of the task. These are the pure parts of that. The circuit is unchanged (P-12): it proves "this committed plan
// reaches the milestone within B", and it cannot know that one task's duration came from somebody else's proof. So the
// link between the two proofs is not proved; the only thing checkable from outside is the inequality below.
import type { IssueInput } from './graph';

/**
 * The issues, with the remaining days of each issue named in `bounds` replaced by that bound. A sub-supplier's bound is
 * working days to its milestone, which is what the waiting task lasts. Nothing else changes, and the input is not touched.
 */
export function withUpstreamDays(issues: readonly IssueInput[], bounds: ReadonlyMap<string, number>): IssueInput[] {
  return issues.map((i) => (bounds.has(i.key) ? { ...i, remainingDays: bounds.get(i.key) ?? null } : i));
}

/** The keys of `issues`, in plan order, that a sub-supplier's bound stands in for. */
export function upstreamKeysIn(issues: readonly IssueInput[], bounds: ReadonlyMap<string, number>): string[] {
  return issues.filter((i) => bounds.has(i.key)).map((i) => i.key);
}

/**
 * Every task of a plan lies on a path to the milestone, so the milestone finishes no sooner than its longest task. A
 * supplier that used a sub-supplier's bound as one task's duration therefore sends a bound at least that large (both are
 * rungs of the ladder). A smaller one contradicts "includes". It does not show the plan used the date, only that the
 * claim is not self-contradictory.
 */
export function boundCoversUpstream(ownDays: number, upstreamDays: number): boolean {
  return ownDays >= upstreamDays;
}
