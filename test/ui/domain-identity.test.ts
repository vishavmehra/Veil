// The words for the domain check (roadmap §2.2 #8): every reason the backend can give has a sentence, a failed check says
// what to do, nothing overclaims, and a site without the lookup shows no domain field at all (the fingerprint check is
// unchanged). Pure helpers; the screen only places their results.
import { describe, expect, it } from 'vitest';
import { DOMAIN_CHECK_REASONS, domainCheckMessage, type PartnerList } from '@veil/core';
import { COPY } from '../../static/shared/copy';
import {
  domainFailureText,
  lookupOffered,
  checkedLine,
  ownFileLines,
  skipLine,
  verifiedDomainOf,
} from '../../static/shared/domain-identity';

const list = (extra: Partial<PartnerList> = {}): PartnerList => ({ fingerprint: '0123456789abcdef', partners: [], ...extra });
const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

describe('domainFailureText', () => {
  it('has words for every reason, names the domain where the sentence does, and leaves no placeholder open', () => {
    for (const r of DOMAIN_CHECK_REASONS) {
      const text = domainFailureText(`pairing: ${domainCheckMessage(r)}`, 'acme-supply.com');
      expect(text, r).toBeDefined();
      expect(text, r).not.toMatch(/\{\w+\}/);
    }
    expect(domainFailureText(domainCheckMessage('not-found'), 'acme-supply.com')).toContain('acme-supply.com');
  });

  it('tells the person not to confirm when the keys or the file do not match, and to compare fingerprints when the lookup could not run', () => {
    for (const r of ['wrong-keys', 'org-mismatch', 'fingerprint-mismatch', 'bad-signature'] as const) {
      expect(domainFailureText(domainCheckMessage(r), 'x.com'), r).toMatch(/Do not confirm/);
    }
    for (const r of ['unavailable', 'not-found', 'unreachable'] as const) {
      expect(domainFailureText(domainCheckMessage(r), 'x.com'), r).toMatch(/compare the fingerprints/i);
    }
  });

  it('says nothing for an error that is not a domain check, so the screen shows that error as it came', () => {
    expect(domainFailureText('only a Jira administrator can do this', 'x.com')).toBeUndefined();
    expect(domainFailureText('', 'x.com')).toBeUndefined();
  });
});

describe('what the screen offers', () => {
  it('offers the domain field only when the backend says it can look a domain up', () => {
    expect(lookupOffered(undefined)).toBe(false);
    expect(lookupOffered(list())).toBe(false);
    expect(lookupOffered(list({ domainLookup: true }))).toBe(true);
  });

  it('finds the verified domain of one partner, and of none when there is no record', () => {
    const verified = [{ partner: A, domain: 'acme-supply.com', checkedAt: '2026-12-17T09:00:00.000Z' }];
    expect(verifiedDomainOf(list({ verifiedDomains: verified }), A)).toEqual(verified[0]);
    expect(verifiedDomainOf(list({ verifiedDomains: verified }), B)).toBeUndefined();
    expect(verifiedDomainOf(list(), A)).toBeUndefined();
    expect(verifiedDomainOf(undefined, A)).toBeUndefined();
  });

  it('says what was checked, when, and what that shows; and only then that fingerprints can be skipped', () => {
    const v = { partner: A, domain: 'acme-supply.com', checkedAt: '2026-12-17T09:00:00.000Z' };
    expect(checkedLine(v)).toContain('acme-supply.com');
    expect(checkedLine(v)).toMatch(/control of that web site, nothing more/);
    expect(skipLine(' acme-supply.com ')).toBe('If you know that acme-supply.com belongs to this partner, you do not need to compare fingerprints.');
  });

  it('shows the file to publish with its address and the same limit', () => {
    const lines = ownFileLines({ url: 'https://acme-supply.com/.well-known/veil-identity.json', text: '{}\n' });
    expect(lines.publish).toContain('https://acme-supply.com/.well-known/veil-identity.json');
    expect(lines.limit).toMatch(/control of the site, nothing more/);
  });
});

describe('the wording', () => {
  const ids = Object.keys(COPY).filter((k) => k.startsWith('tx.pair.domain.')) as (keyof typeof COPY)[];

  it('is all there, and claims control of a web site and nothing about who runs it', () => {
    expect(ids.length).toBeGreaterThanOrEqual(12);
    const all = ids.map((id) => COPY[id]).join(' ');
    expect(all).toMatch(/control of (?:that|the) web site|control of the site/);
    for (const bad of [/\bverified identity\b/i, /\btrusted\b/i, /\bauthentic/i, /\bproves? who\b/i, /\bcertif/i]) {
      expect(all).not.toMatch(bad);
    }
  });

  it('every failure of the domain check has a sentence', () => {
    for (const r of DOMAIN_CHECK_REASONS) expect(COPY[`tx.pair.domain.err.${r}` as keyof typeof COPY], r).toBeTypeOf('string');
  });
});
