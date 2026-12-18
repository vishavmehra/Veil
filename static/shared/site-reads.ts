// What the screens read from this site's own backend: the partners it has paired with, and a ticket's saved policy
// (`partner.list` and `gate.getPolicy`, added with the owner's approval on 2026-12-17). Plain functions over the typed
// `Invoke`, so tests can swap the backend. Nothing here computes a fingerprint: the backend does, from both public
// keys, and every screen shows that string unchanged (B-07).
import type { OrgId, PartnerList, PartnerSummary, SentBound } from '@veil/core';
import type { Invoke } from './bridge';
import { t } from './copy';
import { partnerName } from './format';
import type { PolicyValue } from './PolicyForm';
import type { KnownPartner } from './store';

export const loadPartnerList = (invoke: Invoke): Promise<PartnerList> => invoke('partner.list', {});

/** A partner as a screen lists it. `fingerprint` is the backend's string, byte for byte. */
export type PartnerRow = Pick<PartnerSummary, 'id' | 'name' | 'fingerprint' | 'state' | 'budget'>;

export const partnerRows = (list: PartnerList): PartnerRow[] =>
  list.partners.map((p) => ({ id: p.id, name: p.name, fingerprint: p.fingerprint, state: p.state, budget: p.budget }));

/**
 * The partners a screen offers: the backend's list first (it is the record), then any partner this browser was given by
 * id that the backend does not list. A name the backend has not set falls back to one this browser remembers. The site's
 * own loopback partner (the guided demo) has none: its keys are this site's keys, so its fingerprint equals this site's,
 * and it is called "this site" instead of showing an empty name.
 *
 * Pairing stores no site name (`name` is '' when a partner is joined or accepted; the address it stores is an opaque web
 * trigger URL that `partner.list` does not return). The one name-like fact the list already carries is the domain whose
 * published file listed this partner's keys (`verifiedDomains`), so a partner confirmed by domain is named by it; any
 * other partner shows as a short id. Live check 2026-12-18: every picker showed short ids.
 */
export function partnersFrom(list: PartnerList, known: readonly KnownPartner[]): KnownPartner[] {
  const listed = list.partners.map((p): KnownPartner => ({
    id: p.id,
    name:
      listedName(p, list.fingerprint) ||
      (list.verifiedDomains?.find((v) => v.partner === p.id)?.domain ?? '') ||
      (known.find((k) => k.id === p.id)?.name ?? ''),
    state: p.state,
  }));
  return [...listed, ...known.filter((k) => !listed.some((p) => p.id === k.id))];
}

/** The name the backend set, else "this site" for the loopback partner (same fingerprint as this site), else ''. */
export function listedName(p: { name: string; fingerprint: string }, ownFingerprint: string): string {
  if (p.name !== '') return p.name;
  return p.fingerprint === ownFingerprint ? t('tx.demo.loopback.name') : '';
}

/** A partner row as a screen names it: the listed name, else "this site" for the loopback partner, else a short id. Never empty. */
export const rowName = (p: { id: string; name: string; fingerprint: string }, ownFingerprint: string): string =>
  partnerName(p.id, [{ id: p.id, name: listedName(p, ownFingerprint) }]);

/** A ticket's policy in the shape the policy form edits. `saved` is false when these are the gate's defaults. */
export interface LoadedPolicy {
  saved: boolean;
  value: PolicyValue;
}

export async function loadPolicy(invoke: Invoke, scope: string): Promise<LoadedPolicy> {
  const p = await invoke('gate.getPolicy', { scope });
  return {
    saved: p.saved,
    value: { schemaId: p.schemaId, budgetBits: p.budgetBits, overrides: { ...p.labelOverrides } },
  };
}

/** The bounds this site sent `partner` on requests still open, from `partner.list` (P1 slip propagation, supplier side). */
export const sentBoundsOf = (list: PartnerList, partner: OrgId): readonly SentBound[] =>
  (list.sentBounds ?? []).filter((b) => b.partner === partner);

/** Those the daily check found no longer fit the step that was sent: a refreshed date is due. */
export const refreshDueOf = (list: PartnerList, partner: OrgId): SentBound[] =>
  sentBoundsOf(list, partner).filter((b) => b.refreshDueSince !== undefined);
