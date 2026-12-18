// The data owner's second way to close a released probe (technical-doc §4.1): not answering it. The portal reports it
// on `gate.recordAnswer` as `{ probeId, withhold: true }`, so the resolver table keeps its twenty names. The gate's
// order of steps (P-14) is untouched: a withhold goes through `markWithheld`, which keeps the charge, records the
// crossing and tells the asker (I-2, I-3, D-38).
import { DEFAULT_TICKET_BUDGET_BITS, HAR_SCHEMA, type ResolverRequest, type ResolverResponse } from '@veil/core';
import type { Deps } from '../deps';
import { isId, isScope } from '../state/keys';
import { loadPolicy, loadProbe } from '../state/records';
import { gateRecordAnswer, markWithheld } from './gate';

/**
 * Only a charged probe can be withheld: one the gate refused is already closed, one answered has left. A repeat of the
 * same decision is fine and tells the asker nothing twice. The charge stands whatever happens here (I-2).
 * ponytail: a withhold racing a `gate.recordAnswer` for the same probe is last-write-wins; the portal offers only one
 * of the two for a pending probe. Take a transaction on the probe record if that ever changes.
 */
async function withholdProbe(deps: Deps, probeId: string): Promise<boolean> {
  if (!isId(probeId)) throw new Error('withhold: bad probe id');
  const rec = await loadProbe(deps, probeId);
  if (rec === undefined) return false;
  if (rec.status === 'withheld') return true;
  return markWithheld(deps, probeId);
}

/** `gate.recordAnswer`: an answer from the owner's browser, or the owner's decision to withhold the probe. */
export async function recordAnswerOrWithhold(
  deps: Deps,
  req: ResolverRequest<'gate.recordAnswer'>,
): Promise<ResolverResponse<'gate.recordAnswer'>> {
  if (!('withhold' in req)) return gateRecordAnswer(deps, req);
  // The wire is untyped JSON: only the literal `true` is a withhold, anything else is a malformed request.
  if (req.withhold !== true) return { ok: false };
  return { ok: await withholdProbe(deps, req.probeId) };
}

/** `gate.getPolicy`: the policy stored for a ticket, or the defaults the gate applies when none was saved (owner approval 2026-12-17). */
export async function gateGetPolicy(
  deps: Deps,
  req: ResolverRequest<'gate.getPolicy'>,
): Promise<ResolverResponse<'gate.getPolicy'>> {
  if (!isScope(req.scope) || req.scope === 'relationship') {
    throw new Error('policy: a policy belongs to a ticket scope');
  }
  const stored = await loadPolicy(deps, req.scope);
  if (stored === undefined) {
    return { saved: false, schemaId: HAR_SCHEMA.id, budgetBits: DEFAULT_TICKET_BUDGET_BITS, labelOverrides: {} };
  }
  return {
    saved: true,
    schemaId: stored.schemaId,
    budgetBits: stored.budgetBits,
    labelOverrides: { ...stored.labelOverrides },
  };
}
