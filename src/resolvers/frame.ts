// Which ticket the calling frame is open on, from the Forge context rather than the payload (SEC-04). One resolver
// function serves the issue panel, the portal request panel and the Veil page, and a payload is whatever the browser
// sends, so a panel open on one ticket could name another. For the two panels the Forge context says which ticket the
// frame is rendered on, and a payload that names a different one is refused before any handler runs. The Veil page is a
// global page with no ticket of its own (its screens ask for a key), the Rovo actions do not come through here, and a
// call with no such key is not restricted: this is a second check on the browser's word, not a replacement for the
// gate, which decides from the probe and the account whoever calls (P-14).
//
// VERIFY IN FORGE (U-04, SEC-04): the developer.atlassian.com module pages (read 2026-12-17) list `issue.key` for
// `jira:issuePanel` and `request.key` for `jiraServiceManagement:portalRequestDetailPanel` in the extension context.
// That the same object reaches the resolver as `context.extension` has not been seen on a real site. If it does not,
// `frameKeyOf` is undefined and nothing is refused (today's behaviour). Check with `forge logs` on the first deploy,
// then decide whether a panel module without a key should be refused.
import type { ResolverName, ResolverRequest } from '@veil/core';
import type { CallContext, Deps } from '../deps';
import { isId } from '../state/keys';
import { loadOutProbe, loadProbe } from '../state/records';

const RELATIONSHIP = 'relationship';

const asObject = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/**
 * The key of the request a portal panel is rendered on, or undefined. Only the data owner's portal panel is bound to
 * its own ticket. The vendor's issue panel sits on the vendor's own issue and names the customer's ticket, which has a
 * different key on another site, so binding it to its own key would refuse every two-site probe (found on the dev
 * sites, 2026-12-17). The gate still decides from the probe and the partner's account, whoever calls.
 */
export function frameKeyOf(extension: unknown): string | undefined {
  const e = asObject(extension);
  return e === undefined ? undefined : nonEmpty(asObject(e['request'])?.['key']);
}

/** The key of the issue an issue panel is rendered on (the caller's own issue), or undefined. */
export function panelIssueKeyOf(extension: unknown): string | undefined {
  const e = asObject(extension);
  return e === undefined ? undefined : nonEmpty(asObject(e['issue'])?.['key']);
}

const refuse = (): never => {
  throw new Error('scope: this panel is open on a different ticket');
};

/**
 * Refuses a call whose ticket scope differs from the ticket the frame is open on. The relationship account is shared by
 * every ticket of a partner (D-32) and stays reachable; every other scope must be this frame's own. A probe is named by
 * its id on `gate.recordAnswer`, so its scope is read from the stored record.
 */
export async function assertFrameScope<N extends ResolverName>(
  deps: Deps,
  name: N,
  req: ResolverRequest<N>,
  ctx: CallContext,
): Promise<void> {
  const key = frameKeyOf(ctx.extension);
  if (key === undefined) return;
  const own = `ticket:${key}`;
  const body = asObject(req);
  if (body === undefined) return;
  const scope = body['scope'];
  if (typeof scope === 'string' && scope !== RELATIONSHIP && scope !== own) refuse();
  const probeId = body['probeId'];
  if (name === 'gate.recordAnswer' && isId(probeId)) {
    const rec = await loadProbe(deps, probeId);
    if (rec !== undefined && rec.scope !== own) refuse();
  }
  // The Inspector drawer's lookup names a question by its id too (live check 3, N1): a received one or a sent one.
  const ref = body['ref'];
  if (name === 'inspector.entry' && isId(ref)) {
    const rec = (await loadProbe(deps, ref)) ?? (await loadOutProbe(deps, ref));
    if (rec !== undefined && rec.scope !== own) refuse();
  }
}
