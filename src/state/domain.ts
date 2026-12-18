// Domain-bound identity, backend half (roadmap §2.2 #8; design-doc §13.3, flow §1.3). The rules are in core
// (`identity/statement.ts`); this file adds what core may not do: sign with the site key, make the one request, and keep
// the result. What a passing check shows: whoever serves that file at that domain over HTTPS, at that moment, holds the
// private key of the partner's keys and says they are theirs. Control of the domain's web server, nothing more.
import {
  buildIdentityFile,
  checkIdentityFile,
  domainCheckMessage,
  identityFileText,
  identityFileUrl,
  normalizeDomain,
  type DomainCheckReason,
  type IdentityCrypto,
  type Partner,
  type VerifiedDomain,
} from '@veil/core';
import { hex, orgIdOf, sign, unhex, utf8, verify } from '@veil/crypto';
import { isoOf, type Deps } from '../deps';
import { fingerprintOf, siteIdentity } from './identity';
import { K } from './keys';

/**
 * CONFIG-GAP (like `lifetime.ts`): the published file is about 700 bytes; this is a cap with room for a longer domain,
 * not a measured number. Until the owner moves it to `config.ts` it lives here.
 */
export const DOMAIN_FILE_MAX_BYTES = 4096;
/** CONFIG-GAP: the same ten seconds the pairing address read uses (`partner.ts`). */
export const DOMAIN_FETCH_TIMEOUT_MS = 10_000;

const ops: IdentityCrypto = {
  orgOf: (signKey) => orgIdOf(unhex(signKey)),
  fingerprintOf,
  verify: (sig, text, signKey) => verify(unhex(sig), utf8(text), unhex(signKey)),
};

/** The text of a domain field, or undefined when the person left it blank. */
export const domainInput = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : undefined;

/** This site's own file for `input` (its domain), signed with the site key. Only the backend holds that key. */
export async function ownIdentityFile(deps: Deps, input: string): Promise<{ url: string; text: string }> {
  const domain = normalizeDomain(input);
  if (domain === undefined) throw new Error(domainCheckMessage('bad-domain'));
  const me = await siteIdentity(deps);
  const file = buildIdentityFile(
    { domain, org: me.org, signKey: me.signKeyHex, sealKey: me.sealKeyHex, fingerprint: me.fingerprint },
    (text) => hex(sign(utf8(text), me.sign.secretKey)),
  );
  return { url: identityFileUrl(domain), text: identityFileText(file) };
}

async function attempt(
  deps: Deps,
  keys: Pick<Partner, 'signKey' | 'sealKey'>,
  input: string,
): Promise<{ domain: string } | DomainCheckReason> {
  if (deps.platform.fetchIdentityFile === undefined) return 'unavailable';
  const domain = normalizeDomain(input);
  if (domain === undefined) return 'bad-domain';
  let res;
  try {
    res = await deps.platform.fetchIdentityFile(identityFileUrl(domain), {
      timeoutMs: DOMAIN_FETCH_TIMEOUT_MS,
      maxBytes: DOMAIN_FILE_MAX_BYTES,
    });
  } catch {
    return 'unreachable'; // the reason is not logged: an error text from a foreign host is not ours to keep
  }
  if (res.status === 404) return 'not-found';
  if (res.status < 200 || res.status >= 300) return 'unreachable';
  if (res.tooLarge === true || utf8(res.text).length > DOMAIN_FILE_MAX_BYTES) return 'too-large';
  const check = checkIdentityFile(res.text, { domain, signKey: keys.signKey, sealKey: keys.sealKey }, ops);
  return check.ok ? { domain } : check.reason;
}

/**
 * Looks `input` up and checks that the file there lists exactly these keys. Returns the domain in normal form, or throws
 * with a `domain-check:<reason>` message. One log line with the outcome and the rule name, never the domain or a key.
 */
export async function lookupDomain(
  deps: Deps,
  keys: Pick<Partner, 'signKey' | 'sealKey'>,
  input: string,
): Promise<string> {
  const outcome = await attempt(deps, keys, input);
  deps.log('pairing.domain_checked', typeof outcome === 'string' ? { ok: false, reason: outcome } : { ok: true });
  if (typeof outcome === 'string') throw new Error(domainCheckMessage(outcome));
  return outcome.domain;
}

interface StoredDomainCheck {
  v: 1;
  domain: string;
  /** The fingerprint of the keys the file listed: the record is only shown while the partner still holds them. */
  fingerprint: string;
  at: string; // ISO
}

/** Remembers that `domain` listed `partner`'s keys, now. */
export const saveDomainCheck = (deps: Deps, partner: Partner, domain: string): Promise<void> =>
  deps.store.set(K.domainCheck(partner.id), {
    v: 1,
    domain,
    fingerprint: fingerprintOf(partner.signKey, partner.sealKey),
    at: isoOf(deps.now()),
  } satisfies StoredDomainCheck);

/** The domains looked up so far, for the partners that still hold the keys that were found there. */
export async function verifiedDomains(deps: Deps, partners: readonly Partner[]): Promise<VerifiedDomain[]> {
  const out: VerifiedDomain[] = [];
  for (const p of partners) {
    const rec = await deps.store.get<StoredDomainCheck>(K.domainCheck(p.id));
    if (rec !== undefined && rec.fingerprint === fingerprintOf(p.signKey, p.sealKey)) {
      out.push({ partner: p.id, domain: rec.domain, checkedAt: rec.at });
    }
  }
  return out;
}
