// The Inspector's two reads (technical-doc §4.1, design-doc §14): the timeline of everything that crossed to or from
// one partner, and the transcript of one ticket for export. Facts only; the sentences are the panel's copy.
import {
  INSPECTOR_PAGE_SIZE,
  verifyChain,
  type Crossing,
  type LedgerEntry,
  type OrgId,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import type { Deps } from '../deps';
import { isOrg, isScope, K } from '../state/keys';
import { loadCrossings, loadTranscript } from '../state/records';

/**
 * Which rows belong to one ticket (live-check bug 11). The refs of this partner's ledger entries on it hold every question
 * the owner's gate decided there and every date, notice or event it charged there; the asker's index of what it sent holds
 * its own questions. Add the ticket's closing row and the dates and completion days received for its issue. Rows of no
 * ticket (history fingerprints) are left out. Two lists, no record read.
 */
async function ofTicket(deps: Deps, partner: OrgId, scope: string): Promise<(c: Crossing) => boolean> {
  const sent = K.outScopePrefix(scope);
  const refs = new Set([
    ...(await deps.store.list<LedgerEntry>(K.ledgerEntries(partner, scope))).map((r) => r.value.ref),
    ...(await deps.store.list<unknown>(sent)).map((r) => r.key.slice(sent.length)),
  ]);
  const key = scope.slice('ticket:'.length);
  return (c) => refs.has(c.ref) || c.ref === scope || c.verifiedBound?.issueKey === key || c.verifiedCompletion?.issueKey === key;
}

/**
 * `inspector.timeline`: one page, oldest first. The cursor is the position of the first row of the next page. With a ticket
 * `scope`, only that ticket's rows, filtered before paging, so they are on the first page however many came before.
 */
export async function inspectorTimeline(
  deps: Deps,
  req: ResolverRequest<'inspector.timeline'>,
): Promise<ResolverResponse<'inspector.timeline'>> {
  if (!isOrg(req.partner)) throw new Error('inspector: bad partner');
  if (req.scope !== undefined && (!isScope(req.scope) || req.scope === 'relationship')) throw new Error('inspector: bad scope');
  const start = req.cursor === null ? 0 : Number(req.cursor);
  if (!Number.isSafeInteger(start) || start < 0) throw new Error('inspector: bad cursor');
  const loaded = await loadCrossings(deps, req.partner);
  const all = req.scope === undefined ? loaded : loaded.filter(await ofTicket(deps, req.partner, req.scope));
  const items = all.filter((c) => c.n >= start).slice(0, INSPECTOR_PAGE_SIZE);
  const last = items[items.length - 1];
  const more = last !== undefined && all.some((c) => c.n > last.n);
  return { items, next: more && last !== undefined ? String(last.n + 1) : null };
}

/** `inspector.export`: the transcript chain of a ticket. Refuses to export a chain that does not verify (AT-09). */
export async function inspectorExport(
  deps: Deps,
  req: ResolverRequest<'inspector.export'>,
): Promise<ResolverResponse<'inspector.export'>> {
  if (!isOrg(req.partner) || !isScope(req.scope) || req.scope === 'relationship') {
    throw new Error('inspector: bad partner or scope');
  }
  const chain = await loadTranscript(deps, req.scope);
  const check = verifyChain(chain, sha256Hex);
  if (!check.ok) throw new Error(`inspector: the transcript does not verify at entry ${check.at}`);
  return chain;
}
