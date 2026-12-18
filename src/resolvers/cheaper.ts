// Least-disclosure request (design-doc §8.2, probe-language §9; owner approval 2026-12-18). Under a question that costs bits,
// the data owner asks the asker to send a cheaper form of it instead. Both halves are here:
//   `probe.askCheaper` (data owner's portal): the backend picks the form with core `lessDisclosing` on the probe's own text and
//     the schema in force, records a 0-bit ledger entry and an Inspector row, and sends `{ probeId, text }` to the asker.
//   `receiveCheaperRequest` (inbound, asker): checks the form against its own copy of the schema and its own sent question,
//     then records the same 0-bit entry and row. The asker's panel shows it as a suggestion; the person still sends it.
// What crosses is probe text and an id: no file, record, answer or value (I-1). The form depends on the probe text and the
// owner's label policy only, never on the file, so it is priced at 0 bits (I-2). Nothing is refunded: the original question
// keeps its charge whether it is answered, declined or replaced (I-2, P-6). One request per question, on both sides.
import {
  acceptRequestedForm,
  isUlid,
  lessDisclosing,
  MAX_PROBE_CHARS,
  recordRequest,
  SCHEMAS,
  type OrgId,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import type { Deps } from '../deps';
import { K, isId, isScope } from '../state/keys';
import { loadAccounts, saveRecorded } from '../state/ledger';
import { activePartner } from '../state/partners';
import { loadOutProbe, loadProbe, recordCrossing } from '../state/records';
import { enqueueAndFlush } from '../transport/outbox';
import { schemaInForce } from './gate';

/**
 * Claims `key` (one request per question), then writes the 0-bit entries on the ticket and relationship accounts. If the
 * ledger write fails the claim is let go, so a retry can run; a second request for the same question is refused.
 */
async function claimAndRecord(deps: Deps, key: string, partner: OrgId, scope: string, probeId: string): Promise<boolean> {
  if (!(await deps.store.createIfAbsent(key, { v: 1, at: deps.now() }))) return false;
  try {
    const accounts = await loadAccounts(deps, partner, scope);
    await saveRecorded(deps, partner, scope, recordRequest(accounts, probeId, new Date(deps.now()).toISOString()));
  } catch (e) {
    await deps.store.delete(key);
    throw e;
  }
  return true;
}

/**
 * `probe.askCheaper`: data owner side. Only a question this ticket received, released with a cost in bits, and not answered
 * (still waiting, or declined: the two decisions are independent). The browser names the question; the form is the
 * backend's pick, so the request says nothing the owner chose beyond asking.
 */
export async function probeAskCheaper(
  deps: Deps,
  req: ResolverRequest<'probe.askCheaper'>,
): Promise<ResolverResponse<'probe.askCheaper'>> {
  const { probeId, scope } = req;
  if (!isId(probeId) || !isScope(scope) || scope === 'relationship') throw new Error('cheaper: bad question or ticket');
  const rec = await loadProbe(deps, probeId);
  if (rec === undefined || rec.scope !== scope) throw new Error('cheaper: no such question on this ticket');
  if (rec.decision.kind !== 'release' || rec.decision.costBits === 0 || (rec.status !== 'charged' && rec.status !== 'withheld')) {
    throw new Error('cheaper: only a question that costs bits and has no answer can be asked in a cheaper form');
  }
  const schema = await schemaInForce(deps, scope, rec.probe);
  const form = schema === undefined ? undefined : lessDisclosing(rec.probe.text, schema)[0];
  if (form === undefined) throw new Error('cheaper: this question has no cheaper form');
  const partner = await activePartner(deps, rec.partner);

  if (!(await claimAndRecord(deps, K.cheaperOut(probeId), partner.id, scope, probeId))) {
    throw new Error('cheaper: a cheaper form was already asked for this question');
  }
  const requested = { text: form.text, costBits: form.costBits };
  await recordCrossing(deps, partner.id, { kind: 'cheaper-request', ref: probeId, costBits: 0, requested });
  await enqueueAndFlush(deps, partner.id, { type: 'control', op: 'cheaper-request', data: { probeId, text: form.text } });
  deps.log('cheaper.sent', { probe: probeId }); // an id, never the text
  return requested;
}

/**
 * Asker side, on a `cheaper-request` control envelope from `from` (after envelope acceptance and the inbound guards). Kept
 * only if: the data is exactly `{ probeId, text }`; the question is one this site sent to `from` and has no answer; the text
 * is a form of that question which this site's own schema releases at no more bits (core `acceptRequestedForm`); and no
 * request for this question was accepted before. Anything else is dropped. Never throws on content.
 */
export async function receiveCheaperRequest(deps: Deps, from: OrgId, data: Record<string, unknown>): Promise<boolean> {
  const keys = Object.keys(data).sort().join(',');
  const { probeId, text } = data;
  if (keys !== 'probeId,text' || typeof probeId !== 'string' || !isUlid(probeId)) return false;
  if (typeof text !== 'string' || text === '' || text.length > MAX_PROBE_CHARS) return false;
  const out = await loadOutProbe(deps, probeId);
  if (out === undefined || out.to !== from || (out.status !== 'sent' && out.status !== 'withheld')) return false;
  const schema = Object.hasOwn(SCHEMAS, out.probe.schemaId) ? SCHEMAS[out.probe.schemaId] : undefined;
  const form = schema === undefined ? undefined : acceptRequestedForm(out.probe.text, text, schema);
  if (form === undefined) return false;

  if (!(await claimAndRecord(deps, K.cheaperIn(probeId), from, out.scope, probeId))) return false; // one per question
  await recordCrossing(deps, from, {
    kind: 'cheaper-request',
    ref: probeId,
    costBits: 0,
    requested: { text: form.text, costBits: form.costBits },
  });
  deps.log('cheaper.received', { probe: probeId });
  return true;
}
