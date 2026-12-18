// Words and reads for the domain check on the Partners page (roadmap §2.2 #8). Plain functions over what the backend
// returned, so the screen only places them. The claim is the smallest true one: a file on that domain's web site lists the
// partner's keys, at the time of the check. Nothing here says who the partner is.
import { domainCheckReasonOf, type DomainCheckReason, type OrgId, type PartnerList, type VerifiedDomain } from '@veil/core';
import { t, type CopyId } from './copy';
import { formatTime } from './format';

const REASON_TEXT: Record<DomainCheckReason, CopyId> = {
  'bad-domain': 'tx.pair.domain.err.bad-domain',
  unavailable: 'tx.pair.domain.err.unavailable',
  'not-found': 'tx.pair.domain.err.not-found',
  unreachable: 'tx.pair.domain.err.unreachable',
  'too-large': 'tx.pair.domain.err.too-large',
  malformed: 'tx.pair.domain.err.malformed',
  'wrong-domain': 'tx.pair.domain.err.wrong-domain',
  'wrong-keys': 'tx.pair.domain.err.wrong-keys',
  'org-mismatch': 'tx.pair.domain.err.org-mismatch',
  'fingerprint-mismatch': 'tx.pair.domain.err.fingerprint-mismatch',
  'bad-signature': 'tx.pair.domain.err.bad-signature',
};

/**
 * The sentence for a failed domain check, or undefined when the error is something else (the screen then shows it as it came).
 * VERIFY IN FORGE (U-17): the text a resolver throws reaches `invoke()`'s rejection (the Partners page already relies on it
 * for "only a Jira administrator can do this"). If the platform masks it, the page shows its generic error and the person
 * compares fingerprints; nothing else depends on the wording.
 */
export function domainFailureText(message: string, domain: string): string | undefined {
  const reason = domainCheckReasonOf(message);
  return reason === undefined ? undefined : t(REASON_TEXT[reason], { domain: domain.trim() });
}

/** True when this site can look a partner's domain up. When false the page shows no domain field and pairing is unchanged. */
export const lookupOffered = (list: PartnerList | undefined): boolean => list?.domainLookup === true;

export const verifiedDomainOf = (list: PartnerList | undefined, partner: OrgId): VerifiedDomain | undefined =>
  list?.verifiedDomains?.find((v) => v.partner === partner);

/** What a domain check found, and when: the whole claim. */
export const checkedLine = (v: VerifiedDomain): string =>
  t('tx.pair.domain.checked', { domain: v.domain, when: formatTime(v.checkedAt) });

/** The one thing a domain check lets a person skip, and only if they know the domain is the partner's. Shown beside the field. */
export const skipLine = (domain: string): string => t('tx.pair.domain.skip', { domain: domain.trim() });

/** What goes with the file a site is asked to publish: where, and what a partner learns from it. */
export const ownFileLines = (file: { url: string; text: string }): { publish: string; limit: string } => ({
  publish: t('tx.pair.domain.own.publish', { url: file.url }),
  limit: t('tx.pair.domain.own.limit'),
});
