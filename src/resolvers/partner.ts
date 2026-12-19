// Pairing (flow §1, D-36). Two sites exchange keys under a one-time code, people compare fingerprints out of band, and
// each administrator confirms. The code is never sent: each pairing message carries an HMAC under it, and the
// messages are signed but not sealed because the peer's seal key is not trusted yet. After that every envelope is sealed.
import {
  PAIRING_CODE_CHARS,
  PAIRING_CODE_TTL_MS,
  PARTNER_NAME_MAX_CHARS,
  cleanPartnerName,
  type OrgId,
  type Partner,
  type PartnerSummary,
  type ResolverRequest,
  type ResolverResponse,
} from '@veil/core';
import { orgIdOf, unhex } from '@veil/crypto';
import { isoOf, type Deps } from '../deps';
import { fingerprintOf, siteIdentity } from '../state/identity';
import { K, isOrg } from '../state/keys';
import { domainInput, lookupDomain, ownIdentityFile, saveDomainCheck, verifiedDomains } from '../state/domain';
import { loadAccount, RELATIONSHIP } from '../state/ledger';
import { getPartner, listPartners, putPartner } from '../state/partners';
import { recordCrossing } from '../state/records';
import { asHead, pairingMac } from '../transport/body';
import { LOOPBACK_URL } from '../transport/loopback';
import { enqueueAndFlush } from '../transport/outbox';
import { requireAdmin } from './gate';
import { joinLoopback } from './loopback';
import { acceptPartnerHead, currentHead } from './log';
import { listBoundRequestsIn } from './schedule';

// Crockford base32 without U: 32 symbols, so one random byte & 31 picks one with no bias, and no look-alike pairs.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${PAIRING_CODE_CHARS}}$`);
const KEY_RE = /^[0-9a-f]{64}$/;
/** Partners are other Forge sites: only their web trigger host is ever contacted (and the manifest allows only that). */
const INBOUND_URL_RE =
  /^https:\/\/[a-z0-9-]+\.webtrigger\.atlassian\.app\/[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]{1,400}$/;

export const isInboundUrl = (u: unknown): u is string =>
  typeof u === 'string' && u.length <= 500 && INBOUND_URL_RE.test(u);

interface Invite {
  code: string;
  expiresAt: number;
}

async function openInvite(deps: Deps): Promise<Invite | undefined> {
  const raw = await deps.secrets.get(K.invite);
  if (raw === undefined) return undefined;
  const invite = JSON.parse(raw) as Invite;
  return invite.expiresAt > deps.now() ? invite : undefined;
}

/** The pairing code that applies to messages from `from`: the code kept for it, else the open invite (D-36). */
export async function pairingCodeFor(deps: Deps, from: OrgId): Promise<string | undefined> {
  return (await deps.secrets.get(K.join(from))) ?? (await openInvite(deps))?.code;
}

/** Constant-time comparison of two equal-length hex strings (the MAC check must not leak where it differs). */
export function sameMac(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const newCode = (deps: Deps): string =>
  Array.from(deps.rand(PAIRING_CODE_CHARS), (b) => CODE_ALPHABET.charAt(b & 31)).join('');

/**
 * `partner.invite`: a one-time code, valid for PAIRING_CODE_TTL_MS, plus this site's address and fingerprint. With
 * `domain` (this site's own), also the signed file to publish there, so a partner can check the domain instead of the
 * fingerprint (roadmap §2.2 #8). The domain is checked first: a bad one must not replace an open invitation.
 */
export async function partnerInvite(
  deps: Deps,
  req: ResolverRequest<'partner.invite'>,
): Promise<ResolverResponse<'partner.invite'>> {
  await requireAdmin(deps);
  const domain = domainInput(req.domain);
  const identityFile = domain === undefined ? undefined : await ownIdentityFile(deps, domain);
  const me = await siteIdentity(deps);
  const code = newCode(deps);
  const invite: Invite = { code, expiresAt: deps.now() + PAIRING_CODE_TTL_MS };
  await deps.secrets.set(K.invite, JSON.stringify(invite), { ttlSeconds: PAIRING_CODE_TTL_MS / 1000 });
  return {
    code,
    inboundUrl: await deps.platform.inboundUrl(),
    fingerprint: me.fingerprint,
    ...(identityFile === undefined ? {} : { identityFile }),
  };
}

/** What a site tells a peer about itself on the unauthenticated GET of its inbound URL (public keys only). */
export async function publicIdentity(deps: Deps): Promise<{ org: string; signKey: string; sealKey: string }> {
  const me = await siteIdentity(deps);
  return { org: me.org, signKey: me.signKeyHex, sealKey: me.sealKeyHex };
}

/** `partner.join`: the second site enters the code and the first site's address. Sends `pair` (flow §1.1 step 5). */
export async function partnerJoin(
  deps: Deps,
  req: ResolverRequest<'partner.join'>,
): Promise<ResolverResponse<'partner.join'>> {
  await requireAdmin(deps);
  if (req.inboundUrl === LOOPBACK_URL) return joinLoopback(deps); // the guided demo's explicit loopback path (D-51)
  const code = req.code.trim().toUpperCase();
  if (!CODE_RE.test(code)) throw new Error('pairing: the code is not in the expected form');
  if (!isInboundUrl(req.inboundUrl))
    throw new Error("pairing: the address must be the other site's Veil address");

  // The other site's public keys come from its address. A wrong address gives wrong keys, and the fingerprint check
  // between people is what catches that (flow §1.3).
  // VERIFY IN FORGE (U-03): an unauthenticated GET of the web trigger URL reaches the inbound function and returns JSON.
  const res = await deps.platform.http.get(req.inboundUrl, 10_000);
  if (res.status < 200 || res.status >= 300) throw new Error('pairing: the other site did not answer');
  const peer = JSON.parse(res.text) as { org?: unknown; signKey?: unknown; sealKey?: unknown };
  const { org, signKey, sealKey } = peer;
  if (
    typeof signKey !== 'string' ||
    typeof sealKey !== 'string' ||
    !KEY_RE.test(signKey) ||
    !KEY_RE.test(sealKey)
  ) {
    throw new Error('pairing: the other site sent keys in the wrong form');
  }
  const id = orgIdOf(unhex(signKey));
  if (org !== id || !isOrg(id)) throw new Error("pairing: the other site's id does not match its key");
  const me = await siteIdentity(deps);
  if (id === me.org) throw new Error('pairing: a site cannot pair with itself');

  const existing = await getPartner(deps, id);
  if (existing !== undefined && existing.state !== 'pending')
    throw new Error('pairing: already paired with this site');
  const partner: Partner = {
    id,
    name: existing?.name ?? '', // a name an administrator gave this pending partner survives a second join
    inboundUrl: req.inboundUrl,
    signKey,
    sealKey,
    lastSeqIn: existing?.lastSeqIn ?? 0,
    lastSeqOut: existing?.lastSeqOut ?? 0,
    state: 'pending',
  };
  await putPartner(deps, partner);
  await deps.secrets.set(K.join(id), code, { ttlSeconds: PAIRING_CODE_TTL_MS / 1000 });

  const data = {
    signKey: me.signKeyHex,
    sealKey: me.sealKeyHex,
    inboundUrl: await deps.platform.inboundUrl(),
  };
  const mac = pairingMac(code, { type: 'control', op: 'pair', data });
  await enqueueAndFlush(deps, id, { type: 'control', op: 'pair', data, mac });
  return partner;
}

/**
 * `partner.confirm`: this site's administrator has compared fingerprints, or named the partner's domain and the file there
 * lists the keys this site holds for the partner (roadmap §2.2 #8). Activates the partner and sends our head. A failed
 * domain check throws before anything is written; the partner stays pending and the fingerprint comparison still works.
 */
export async function partnerConfirm(
  deps: Deps,
  req: ResolverRequest<'partner.confirm'>,
): Promise<ResolverResponse<'partner.confirm'>> {
  await requireAdmin(deps);
  if (!isOrg(req.partner)) throw new Error('pairing: bad partner');
  const partner = await getPartner(deps, req.partner);
  if (partner === undefined) throw new Error('pairing: unknown partner');
  if (partner.state === 'suspended') throw new Error('pairing: this partner is suspended');
  const named = domainInput(req.domain);
  const domain = named === undefined ? undefined : await lookupDomain(deps, partner, named);
  const active: Partner = { ...partner, state: 'active' };
  await putPartner(deps, active);
  if (domain !== undefined) await saveDomainCheck(deps, active, domain);
  const head = await currentHead(deps);
  await deps.store.set(K.sentHead(partner.id), head); // the partner's pin of us starts here; later proofs extend it
  // I-3 (SEC-09): the head leaves, and its size is how many Jira events this site has logged. Written before it is sent.
  await recordCrossing(deps, partner.id, { kind: 'head', ref: String(head.size), costBits: 0 });
  await enqueueAndFlush(deps, partner.id, { type: 'control', op: 'confirm', data: { head } });
  return active;
}

/**
 * `partner.remove` (live check 3, N4): this site's administrator removes a partner for good. A reinstalled partner site
 * comes back with a new identity, and the tickets bound to the old one refused every question from the new pairing
 * (SEC-02) with no way out. The partner becomes `suspended`: its envelopes are refused, nothing is sent to it, and it cannot
 * be confirmed again. Its ticket bindings are deleted, so the next partner whose question verifies claims the ticket
 * through the gate's own rule; the gate, the charges and the ledger are untouched, and its rows and spent bits stay. One
 * Inspector row records it under that partner (I-3), local and free. Only this site's own bindings change: an asking site
 * cannot rebind a data owner's ticket. Removing again changes nothing.
 * ponytail: the bindings are found by listing every `bind:` key; an index per partner if a site ever has thousands.
 */
export async function partnerRemove(
  deps: Deps,
  req: ResolverRequest<'partner.remove'>,
): Promise<ResolverResponse<'partner.remove'>> {
  await requireAdmin(deps);
  if (!isOrg(req.partner)) throw new Error('pairing: bad partner');
  const partner = await getPartner(deps, req.partner);
  if (partner === undefined) throw new Error('pairing: unknown partner');
  if (partner.inboundUrl === LOOPBACK_URL) throw new Error("pairing: the guided demo's partner cannot be removed");
  if (partner.state === 'suspended') return partner;
  const removed: Partner = { ...partner, state: 'suspended' };
  await putPartner(deps, removed);
  const bound = (await deps.store.list<{ partner?: unknown }>(K.ticketPartnerPrefix)).filter((r) => r.value.partner === partner.id);
  for (const r of bound) await deps.store.delete(r.key);
  await recordCrossing(deps, partner.id, { kind: 'removed', ref: String(bound.length), costBits: 0 });
  return removed;
}

const nameRefusal = (reason: 'too-long' | 'bad-characters'): string =>
  reason === 'too-long'
    ? `partner: the name can be at most ${PARTNER_NAME_MAX_CHARS} characters`
    : 'partner: the name can have letters, numbers, spaces and punctuation only';

/**
 * `partner.setName` (owner approval 2026-12-19 14:00 IST, D-243): this site's administrator gives a paired site a display
 * name, so screens say "Northwind" and not "b1b729d5…". Trimmed; an empty name clears it. It is a label on this site only
 * (I-7): nobody checks it, the fingerprint is what identifies a partner, and it is not in anything signed. It is not a
 * crossing either (I-3): nothing is sent to the partner, no ledger entry is written, no Inspector row. It changes only
 * this site's own record of the partner, in any state. Same read-then-write of the whole record as `partner.confirm`.
 */
export async function partnerSetName(
  deps: Deps,
  req: ResolverRequest<'partner.setName'>,
): Promise<ResolverResponse<'partner.setName'>> {
  await requireAdmin(deps);
  if (!isOrg(req.partner)) throw new Error('pairing: bad partner');
  const cleaned = typeof req.name === 'string' ? cleanPartnerName(req.name) : ({ ok: false, reason: 'bad-characters' } as const);
  if (!cleaned.ok) throw new Error(nameRefusal(cleaned.reason));
  const partner = await getPartner(deps, req.partner);
  if (partner === undefined) throw new Error('pairing: unknown partner');
  const named: Partner = { ...partner, name: cleaned.name };
  await putPartner(deps, named);
  return summaryOf(deps, named);
}

// --- inbound pairing messages (called by the web trigger after envelope acceptance) ----------------------------------

const keysOf = (
  data: Record<string, unknown>,
): { signKey: string; sealKey: string; inboundUrl: string } | undefined => {
  const { signKey, sealKey, inboundUrl } = data;
  if (
    typeof signKey !== 'string' ||
    typeof sealKey !== 'string' ||
    !KEY_RE.test(signKey) ||
    !KEY_RE.test(sealKey)
  )
    return undefined;
  return isInboundUrl(inboundUrl) ? { signKey, sealKey, inboundUrl } : undefined;
};

/** The peer's keys, for acceptance, from the `pair` body of an unknown sender (the signature is then checked with them). */
export function keysInPairBody(
  from: OrgId,
  data: unknown,
): { signKey: string; sealKey: string; inboundUrl: string } | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const keys = keysOf(data as Record<string, unknown>);
  return keys !== undefined && orgIdOf(unhex(keys.signKey)) === from ? keys : undefined;
}

/** `pair` accepted: store the peer as pending, remember the code for retries, answer with `pair-ack` (flow §1.1 step 7). */
export async function handlePair(
  deps: Deps,
  from: OrgId,
  seq: number,
  data: Record<string, unknown>,
): Promise<boolean> {
  const keys = keysInPairBody(from, data);
  const invite = await openInvite(deps);
  const code = (await deps.secrets.get(K.join(from))) ?? invite?.code;
  if (keys === undefined || code === undefined) return false;
  const existing = await getPartner(deps, from);
  if (existing !== undefined && existing.state !== 'pending') return false;
  await putPartner(deps, {
    id: from,
    name: existing?.name ?? '', // as in `partner.join`: a given name survives a second pairing message
    ...keys,
    lastSeqIn: seq,
    lastSeqOut: existing?.lastSeqOut ?? 0,
    state: 'pending',
  });
  await deps.secrets.set(K.join(from), code, { ttlSeconds: PAIRING_CODE_TTL_MS / 1000 });
  await deps.secrets.delete(K.invite); // one-time: a second site cannot use the same code

  const me = await siteIdentity(deps);
  const ack = {
    signKey: me.signKeyHex,
    sealKey: me.sealKeyHex,
    inboundUrl: await deps.platform.inboundUrl(),
  };
  const mac = pairingMac(code, { type: 'control', op: 'pair-ack', data: ack });
  await enqueueAndFlush(deps, from, { type: 'control', op: 'pair-ack', data: ack, mac });
  return true;
}

/** `pair-ack` accepted: the keys must be the ones fetched from the address at join time, or the exchange is refused. */
export async function handlePairAck(
  deps: Deps,
  from: OrgId,
  data: Record<string, unknown>,
): Promise<boolean> {
  const partner = await getPartner(deps, from);
  const keys = keysOf(data);
  return (
    partner !== undefined &&
    keys !== undefined &&
    keys.signKey === partner.signKey &&
    keys.sealKey === partner.sealKey
  );
}

/** `confirm` accepted: the first head of the partner is pinned on trust; later heads must extend it (flow §1.2). */
export async function handleConfirm(
  deps: Deps,
  from: OrgId,
  data: Record<string, unknown>,
): Promise<boolean> {
  const head = asHead(data['head']);
  if (head === undefined) return false;
  const res = await acceptPartnerHead(deps, from, head, undefined);
  if (res.ok) await recordCrossing(deps, from, { kind: 'head', ref: String(head.size), costBits: 0 }); // I-3, SEC-09
  return res.ok;
}

// --- partner.list (owner approval 2026-12-17) ---------------------------------------------------------------------------

/** One row of `partner.list`: the facts a person needs to compare and to budget, and no key, address or counter. */
async function summaryOf(deps: Deps, p: Partner): Promise<PartnerSummary> {
  const account = await loadAccount(deps, p.id, RELATIONSHIP);
  return {
    id: p.id,
    name: p.name,
    fingerprint: fingerprintOf(p.signKey, p.sealKey),
    state: p.state,
    budget: { budgetBits: account.budgetBits, spentBits: account.spentBits },
  };
}

/**
 * `partner.list`: every partner this site knows, with the facts a person needs to compare and to budget. No key, no
 * address and no counter leaves: the keys are what the fingerprint is made from, and the fingerprint is all anyone
 * compares (B-07: the screens show this string, they never compute their own).
 */
export async function partnerList(deps: Deps): Promise<ResolverResponse<'partner.list'>> {
  const me = await siteIdentity(deps);
  const known = await listPartners(deps);
  const partners = await Promise.all(known.map((p) => summaryOf(deps, p)));
  // P1 slip propagation: the bounds this site sent, for the supplier's own Schedule tab. Beside the rows (D-47).
  const sentBounds = (
    await Promise.all(
      known.map(async (p) =>
        (await listBoundRequestsIn(deps, p.id)).flatMap(({ rec }) =>
          rec.sent === undefined
            ? []
            : [
                {
                  partner: p.id,
                  milestone: rec.sent.milestone,
                  snapshotId: rec.sent.snapshotId,
                  days: rec.sent.days,
                  sentAt: isoOf(rec.sent.at),
                  ...(rec.stale === undefined ? {} : { refreshDueSince: isoOf(rec.stale.since) }),
                  ...(rec.completion === undefined
                    ? {}
                    : { completion: { day: isoOf(rec.completion.day).slice(0, 10), state: rec.completion.state } }),
                },
              ],
        ),
      ),
    )
  ).flat();
  const verified = await verifiedDomains(deps, known);
  return {
    fingerprint: me.fingerprint,
    partners,
    ...(sentBounds.length === 0 ? {} : { sentBounds }),
    ...(verified.length === 0 ? {} : { verifiedDomains: verified }),
    ...(deps.platform.fetchIdentityFile === undefined ? {} : { domainLookup: true as const }),
  };
}
