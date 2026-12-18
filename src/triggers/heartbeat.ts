// The hourly scheduled trigger (technical-doc §7.1). It records that it ran, retries every partner's outbox (flow §7.3: a
// failed send is retried by the next trigger; an envelope past its retry window is given up on there), expires probes
// nobody answered, and checks every bound this site has sent once per `HEARTBEAT_MS` (`bound-check.ts`: design-doc B6,
// roadmap P1 #1). It never proves and never sends a bound: proving needs the supplier's browser.
// Public anchoring (`anchor.ts`) stamps this site's latest head and the heads of received dates, a few per run, at the end.
// Re-reading Jira against the log for events that were missed (`RECONCILE_EVERY_MS`) is a separate P1 item and is not here.
import { expireDueProbes } from '../state/expiry';
import type { Deps } from '../deps';
import { K } from '../state/keys';
import { listPartners } from '../state/partners';
import { flush } from '../transport/outbox';
import { anchorBeat } from './anchor';
import { checkSentBounds } from './bound-check';

export async function onHeartbeat(
  deps: Deps,
): Promise<{ at: number; flushed: number; expired: number; checked: number; stale: number; completed: number; anchored: number }> {
  const at = deps.now();
  await deps.store.set(K.heartbeat, { v: 1, at });
  let flushed = 0;
  for (const partner of await listPartners(deps)) {
    if (partner.state === 'suspended') continue;
    try {
      flushed += (await flush(deps, partner.id)).sent;
    } catch {
      deps.log('heartbeat.flush_failed', { partner: partner.id });
    }
  }
  const expired = await expireDueProbes(deps);
  let bounds = { checked: 0, stale: 0, completed: 0 };
  try {
    bounds = await checkSentBounds(deps);
  } catch {
    deps.log('heartbeat.bounds_failed'); // the rest of the trigger's work is done; the next run tries again
  }
  // Public anchoring (roadmap §2.2 #10): last, so a slow time-stamp service delays nothing the partners are waiting for.
  const anchored = await anchorBeat(deps);
  deps.log('heartbeat.ran', { flushed, expired, checked: bounds.checked, stale: bounds.stale, completed: bounds.completed, anchored });
  return { at, flushed, expired, ...bounds, anchored };
}
