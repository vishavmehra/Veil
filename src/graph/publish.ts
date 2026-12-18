// Tell the Teamwork Graph about a bound the customer's site has just verified (roadmap P1 item 5). Called from
// `handleProof` after every check passed. It is a courtesy on top of the proof, so it never throws and never decides
// anything: a missing connection, a missing graph or a failed write is logged and the proof path goes on unchanged.
// What is written is built by `verifiedBoundObject` in core from facts the Jira comment already states (I-1).
import { verifiedBoundObject, type BoundCircuit, type Partner } from '@veil/core';
import { isoOf, type Deps } from '../deps';
import { fingerprintOf } from '../state/identity';
import { graphBoundName, graphBoundText } from '../text';
import { getGraphConnection } from './connection';

export interface VerifiedBound {
  partner: Partner;
  milestoneRef: string;
  boundDays: number;
  /** The customer's own issue the bound was asked for. */
  issueKey: string;
  /** The plan's day, `YYYY-MM-DD`: the same one the Jira comment states. */
  asOf: string;
  /** Which statement the date makes (P1 item 3): the same one the Jira comment states. */
  circuit: BoundCircuit;
}

export async function publishVerifiedBound(deps: Deps, b: VerifiedBound): Promise<void> {
  const skip = (reason: string): void => deps.log('graph.skipped', { reason });
  try {
    if (deps.graph === undefined) return; // this build does not have the graph wired: nothing to say
    const connection = await getGraphConnection(deps);
    if (connection === undefined) return skip('not-connected'); // no administrator has connected the app
    const siteUrl = await deps.graph.siteUrl();
    if (siteUrl === undefined) return skip('no-site-url');
    const verifiedAt = deps.now();
    const fingerprint = fingerprintOf(b.partner.signKey, b.partner.sealKey);
    const made = verifiedBoundObject({
      partner: b.partner.id,
      milestoneRef: b.milestoneRef,
      boundDays: b.boundDays,
      issueKey: b.issueKey,
      siteUrl,
      verifiedAt,
      verifiedAtIso: isoOf(verifiedAt),
      title: graphBoundName(b.issueKey, b.boundDays),
      text: graphBoundText(
        b.boundDays,
        b.asOf,
        { id: b.partner.id, name: b.partner.name, fingerprint },
        b.milestoneRef,
        b.circuit,
      ),
    });
    if (!made.ok) return skip(made.reason);
    await deps.graph.putObject(connection.connectionId, made.object);
    deps.log('graph.published', { partner: b.partner.id });
  } catch (e) {
    // The message names counts and field keys only (`graphPortFrom`); the object and the connection id are not in it.
    deps.log('graph.publish_failed', {
      partner: b.partner.id,
      why: e instanceof Error ? e.message.slice(0, 300) : 'error',
    });
  }
}
