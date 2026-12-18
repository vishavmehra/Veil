// Sub-supplier dates this site holds (two hops, roadmap §2.2 #7). A bound this site verified as a customer is a date it
// may use as the duration of the issue it was asked for, and forward inside its own bound to its own customer. This file
// only decides which stored proofs are usable now; the checks on a proof are `resolvers/proof`'s.
import { HEARTBEAT_MS, type OrgId } from '@veil/core';
import type { Deps } from '../deps';
import type { StoredProof } from '../resolvers/proof';
import { K } from './keys';
import { getFlag, getPartner } from './partners';

/**
 * How old a sub-supplier's plan may be when it is used or checked: one cadence, the period after which the screen already
 * says "not refreshed yet" (`received-bounds.isOverdue`). A supplier's own snapshot is held to `HEAD_MAX_AGE_MS` instead,
 * because it is made at the moment of sending; a sub-supplier proves on its own cadence, so an hour would make every
 * second hop expire between its proofs. One constant, so the owner can give it a value of its own (see the notes).
 */
export const UPSTREAM_MAX_AGE_MS = HEARTBEAT_MS;

export interface UpstreamView {
  /** Per issue of this site that a verified date stands in for: the newest stored proof that can be used now. */
  live: Map<string, StoredProof>;
  /** Issues that have a stored date, none of which can be used now: too old, or its sender is flagged or gone. */
  notCurrent: Set<string>;
}

const planDay = (p: StoredProof): number => p.forward?.proof.leaf.sourceAt ?? 0;

export async function upstreamView(deps: Deps): Promise<UpstreamView> {
  const newest = new Map<string, StoredProof>();
  for (const { value } of await deps.store.list<StoredProof>(K.proof(''))) {
    if (value.forward === undefined) continue;
    const seen = newest.get(value.issueKey);
    if (seen === undefined || planDay(value) > planDay(seen)) newest.set(value.issueKey, value);
  }
  const view: UpstreamView = { live: new Map(), notCurrent: new Set() };
  for (const [issueKey, p] of newest) {
    const sender: OrgId = p.partner;
    const partner = await getPartner(deps, sender);
    const usable =
      partner?.state === 'active' &&
      (await getFlag(deps, sender)) === undefined &&
      Math.abs(deps.now() - planDay(p)) <= UPSTREAM_MAX_AGE_MS;
    if (usable) view.live.set(issueKey, p);
    else view.notCurrent.add(issueKey);
  }
  return view;
}

/** The days each usable date gives its issue, in the form the planner takes. */
export const upstreamDays = (view: UpstreamView): Map<string, number> =>
  new Map([...view.live].map(([key, p]) => [key, p.boundDays]));
