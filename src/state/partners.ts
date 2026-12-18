// Partner records and their flags (technical-doc §3.7, §7.2). Owner: `resolvers/partner` and, for the pinned head,
// `resolvers/log` and `resolvers/proof` (architecture §5).
import type { OrgId, Partner } from '@veil/core';
import type { Deps } from '../deps';
import { K } from './keys';
import { unversioned } from './stored';

type StoredPartner = Partner & { v: 1 };

export async function getPartner(deps: Deps, id: OrgId): Promise<Partner | undefined> {
  const stored = await deps.store.get<StoredPartner>(K.partner(id));
  return stored === undefined ? undefined : unversioned(stored);
}

export const putPartner = (deps: Deps, partner: Partner): Promise<void> =>
  deps.store.set(K.partner(partner.id), { v: 1, ...partner });

export async function listPartners(deps: Deps): Promise<Partner[]> {
  return (await deps.store.list<StoredPartner>(K.partnerPrefix)).map((r) => unversioned(r.value));
}

/** A partner whose head failed the pin check: heads and proofs are refused until an admin reviews it (flow §3.2). */
export interface Flag {
  v: 1;
  reason: string;
  at: string;
}

export const getFlag = (deps: Deps, id: OrgId): Promise<Flag | undefined> => deps.store.get<Flag>(K.flag(id));

export const setFlag = (deps: Deps, id: OrgId, reason: string): Promise<void> =>
  deps.store.set(K.flag(id), { v: 1, reason, at: new Date(deps.now()).toISOString() } satisfies Flag);

export const clearFlag = (deps: Deps, id: OrgId): Promise<void> => deps.store.delete(K.flag(id));

/** The partner, only if it exists and is active; otherwise a clear error (a resolver caller sees a message, not a null). */
export async function activePartner(deps: Deps, id: OrgId): Promise<Partner> {
  const partner = await getPartner(deps, id);
  if (partner === undefined) throw new Error('partner: unknown partner');
  if (partner.state !== 'active') throw new Error('partner: the connection is not active yet');
  return partner;
}
