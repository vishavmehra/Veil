// The anchoring half of the hourly heartbeat (roadmap §2.2 #10): stamp this site's own latest head, then the heads of dates this
// site received, newest first, at most `ANCHOR_PER_BEAT` in all. A head already stamped costs nothing, so a site whose log has not
// grown asks the service for nothing. The first failure ends the beat's stamping: the service is best effort, and a second request
// to a service that just failed only costs time. Never throws; the heartbeat's other work does not depend on it.
import { ANCHOR_PER_BEAT, ANCHOR_SCAN, type Head } from '@veil/core';
import type { Deps } from '../deps';
import { currentHead, syncFrontier } from '../resolvers/log';
import type { StoredProof } from '../resolvers/proof';
import { anchorHead } from '../state/anchor';
import { K } from '../state/keys';

/** Heads stamped by this beat. */
export async function anchorBeat(deps: Deps): Promise<number> {
  if (deps.platform.fetchTimestamp === undefined) return 0;
  try {
    const heads: Head[] = [];
    // An empty log has nothing to timestamp, and signing its head would make this site's keys before anything asked for them.
    if ((await syncFrontier(deps)).frontier.size > 0) heads.push(await currentHead(deps));
    const received = (await deps.store.list<StoredProof>(K.proof(''))).map((r) => r.value).sort((a, b) => b.receivedAt - a.receivedAt);
    for (const p of received.slice(0, ANCHOR_SCAN)) if (p.forward !== undefined) heads.push(p.forward.proof.head);
    let stamped = 0;
    for (const head of heads) {
      if (stamped >= ANCHOR_PER_BEAT) break;
      const outcome = await anchorHead(deps, head);
      if (outcome === 'failed') break;
      if (outcome === 'stamped') stamped++;
    }
    return stamped;
  } catch {
    deps.log('anchor.beat_failed');
    return 0;
  }
}
