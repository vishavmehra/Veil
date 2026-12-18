// Probe lifetime (flow.md §3.1: Charged -> Expired, "no browser within the expiry window"). Expiry is a fact about the
// clock and the probe's status, never about the data (I-2), and it never touches the ledger: the charge stands (D-08).
// It lives beside the gate rather than inside it so the protected processing order (P-14) stays one unbroken file.
import type { ResolverName } from '@veil/core';
import type { Deps } from '../deps';
import { K, isId, isScope } from './keys';
import {
  loadProbe,
  probesOfScope,
  saveOutProbe,
  saveProbe,
  type OutProbe,
  type ProbeRecord,
} from './records';
import { PROBE_EXPIRY_MS } from '../transport/lifetime';

const due = (since: number, now: number): boolean => now - since >= PROBE_EXPIRY_MS;

/** Data owner: a charged probe that waited too long becomes `expired`. True if this call expired it. */
async function expireRecord(deps: Deps, rec: ProbeRecord): Promise<boolean> {
  if (rec.status !== 'charged' || !due(rec.receivedAt, deps.now())) return false;
  await saveProbe(deps, { ...rec, status: 'expired' });
  deps.log('gate.expired', { probe: rec.probe.id });
  return true;
}

/**
 * Called before a resolver that would hand a probe to the browser or take its answer, so a probe past its lifetime is
 * never answered even if the hourly sweep has not run yet. Anything it does not recognise is left to the resolver,
 * which validates its own input.
 */
export async function expireBefore(deps: Deps, name: ResolverName, req: unknown): Promise<void> {
  const r = (typeof req === 'object' && req !== null ? req : {}) as Record<string, unknown>;
  if (name === 'gate.recordAnswer' && isId(r['probeId'])) {
    const rec = await loadProbe(deps, r['probeId']);
    if (rec !== undefined) await expireRecord(deps, rec);
  } else if (name === 'probe.inbox' && isScope(r['scope']) && r['scope'] !== 'relationship') {
    for (const rec of await probesOfScope(deps, r['scope'])) await expireRecord(deps, rec);
  }
}

/**
 * The hourly sweep, both sides: charged probes this site received, and probes this site sent that nobody answered.
 * ponytail: lists every probe record; fine for a hackathon-sized site, add a status index key if it ever is not.
 */
export async function expireDueProbes(deps: Deps): Promise<number> {
  let n = 0;
  for (const { value } of await deps.store.list<ProbeRecord>(K.probePrefix)) if (await expireRecord(deps, value)) n++;
  for (const { value } of await deps.store.list<OutProbe>(K.outProbePrefix)) {
    if (value.status === 'sent' && due(value.sentAt, deps.now())) {
      await saveOutProbe(deps, { ...value, status: 'expired' });
      deps.log('probe.expired', { probe: value.probe.id });
      n++;
    }
  }
  return n;
}
