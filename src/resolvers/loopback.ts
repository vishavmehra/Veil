// The loopback partner of the guided demo (D-51). `partner.join` refuses a site that pairs with itself, and still does
// for an ordinary address. The demo asks for this other path explicitly, by naming the loopback marker as the address.
//
// What it makes: one partner record whose id is this site's own id, with this site's own public keys and the marker
// as its address (`transport/loopback.ts` delivers to it in-process). The keys are read from this site's identity, not
// from a wire, so there is no key exchange to protect and no code to compare; the record starts `pending` and the
// administrator confirms it with the ordinary `partner.confirm`, which sends this site's head to itself and pins it.
//
// Why one id is enough: the asker's records (`outprobe:`, `outscope:`, `breq:out:`) and the owner's (`probe:`,
// `inbox:`, `policy:`, `tx:`, `ledger:`, `breq:in:`) already live under different prefixes, and the ledger is only ever
// written by the owner's gate. The records both roles write under the partner id are `partner:`, `outbox:`,
// `crossing:` and `answer:`; the consequences are in decisions.md D-51.
import type { Partner } from '@veil/core';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { getPartner, putPartner } from '../state/partners';
import { LOOPBACK_URL } from '../transport/loopback';

/** Idempotent: a second call returns the record that exists. Only a Jira administrator reaches this (`partnerJoin`). */
export async function joinLoopback(deps: Deps): Promise<Partner> {
  const me = await siteIdentity(deps);
  const existing = await getPartner(deps, me.org);
  if (existing !== undefined) {
    if (existing.inboundUrl !== LOOPBACK_URL) throw new Error('pairing: a site cannot pair with itself');
    return existing;
  }
  const partner: Partner = {
    id: me.org,
    name: '',
    inboundUrl: LOOPBACK_URL,
    signKey: me.signKeyHex,
    sealKey: me.sealKeyHex,
    lastSeqIn: 0,
    lastSeqOut: 0,
    state: 'pending',
  };
  await putPartner(deps, partner);
  return partner;
}
