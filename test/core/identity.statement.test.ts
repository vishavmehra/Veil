// Domain-bound identity (roadmap §2.2 #8): the statement a site signs to say "these keys are mine, and this is my
// domain", and the check a partner makes on the file it finds there. Pure core: hashing and signing are injected, so
// these tests wire @veil/crypto in the way the backend does.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FINGERPRINT_CHARS,
  DOMAIN_CHECK_REASONS,
  buildIdentityFile,
  checkIdentityFile,
  domainCheckMessage,
  domainCheckReasonOf,
  identityFileText,
  identityFileUrl,
  identitySigningText,
  normalizeDomain,
  type IdentityCrypto,
  type IdentityFile,
  type IdentityRefusal,
} from '@veil/core';
import {
  generateSealKey,
  generateSigningKey,
  hex,
  orgIdOf,
  sha256Hex,
  sign,
  unhex,
  utf8,
  verify,
} from '@veil/crypto';

const crypto: IdentityCrypto = {
  orgOf: (signKey) => orgIdOf(unhex(signKey)),
  fingerprintOf: (signKey, sealKey) => sha256Hex(`${signKey}:${sealKey}`).slice(0, FINGERPRINT_CHARS),
  verify: (sig, text, signKey) => verify(unhex(sig), utf8(text), unhex(signKey)),
};

interface Site {
  signSecret: Uint8Array;
  signKey: string;
  sealKey: string;
}
function newSite(): Site {
  const s = generateSigningKey();
  return { signSecret: s.secretKey, signKey: hex(s.publicKey), sealKey: hex(generateSealKey().publicKey) };
}
function fileFor(site: Site, domain: string): IdentityFile {
  const signKey = site.signKey;
  return buildIdentityFile(
    {
      domain,
      org: crypto.orgOf(signKey),
      signKey,
      sealKey: site.sealKey,
      fingerprint: crypto.fingerprintOf(signKey, site.sealKey),
    },
    (text) => hex(sign(utf8(text), site.signSecret)),
  );
}
const expectOf = (site: Site, domain: string) => ({ domain, signKey: site.signKey, sealKey: site.sealKey });
const refusal = (r: ReturnType<typeof checkIdentityFile>): IdentityRefusal | 'ok' => (r.ok ? 'ok' : r.reason);
/** The check on a published file after someone edited it. */
const edited = (file: IdentityFile, change: Record<string, unknown>): string =>
  JSON.stringify({ ...file, ...change });

describe('normalizeDomain', () => {
  it('lower-cases, trims and drops one trailing dot', () => {
    expect(normalizeDomain('Acme-Supply.COM')).toBe('acme-supply.com');
    expect(normalizeDomain('  acme-supply.com. ')).toBe('acme-supply.com');
    expect(normalizeDomain('a.b.c.example.org')).toBe('a.b.c.example.org');
    expect(normalizeDomain('xn--bcher-kva.example')).toBe('xn--bcher-kva.example');
  });

  it.each([
    '',
    'localhost',
    'acme',
    'acme.local',
    'printer.internal',
    'x.lan',
    '1.0.0.127.in-addr.arpa',
    '10.0.0.1',
    '127.0.0.1',
    '8.8.8.8',
    '1.2.3.4.',
    'https://acme-supply.com',
    'acme-supply.com/path',
    'acme-supply.com:8443',
    'user@acme-supply.com',
    'acme-supply.com?x=1',
    'acme supply.com',
    'acme..com',
    '.acme.com',
    '-acme.com',
    'acme-.com',
    'bücher.example',
    `${'a'.repeat(64)}.com`,
    `${'a.'.repeat(130)}com`,
  ])('refuses %j', (input) => {
    expect(normalizeDomain(input)).toBeUndefined();
  });

  it('refuses a value that is not a string', () => {
    for (const v of [undefined, null, 5, {}, ['a.com']]) expect(normalizeDomain(v)).toBeUndefined();
  });

  it('is idempotent, and everything it accepts is a lower-case host name made of letters, digits, hyphens and dots', async () => {
    await fc.assert(
      fc.property(fc.string(), (s) => {
        const n = normalizeDomain(s);
        if (n === undefined) return true;
        return normalizeDomain(n) === n && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(n) && n.length <= 253;
      }),
      { numRuns: 500 },
    );
  });
});

describe('identityFileUrl', () => {
  it('is https, on the domain, at the well-known path, and nowhere else', () => {
    expect(identityFileUrl('acme-supply.com')).toBe('https://acme-supply.com/.well-known/veil-identity.json');
  });
});

describe('buildIdentityFile and identitySigningText', () => {
  it('signs the canonical JSON of every field but the signature, with sorted keys and no whitespace', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const { sig, ...rest } = file;
    const text = identitySigningText(rest);
    expect(text).toBe(
      `{"domain":"acme-supply.com","fingerprint":"${file.fingerprint}","kind":"veil-identity","org":"${file.org}","sealKey":"${site.sealKey}","signKey":"${site.signKey}","v":1}`,
    );
    expect(crypto.verify(sig, text, site.signKey)).toBe(true);
  });

  it('refuses to sign a domain that is not already in normal form', () => {
    const site = newSite();
    expect(() => fileFor(site, 'Acme-Supply.com')).toThrow(/domain/);
    expect(() => fileFor(site, 'localhost')).toThrow(/domain/);
  });

  it('prints a file a person can publish: JSON, one field per line, ending with a newline', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const text = identityFileText(file);
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(file);
    expect(text.split('\n').length).toBeGreaterThan(8);
  });
});

describe('checkIdentityFile: the file a partner finds on a domain', () => {
  it('accepts the file the site signed, for the domain and keys the checker expects', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const res = checkIdentityFile(identityFileText(file), expectOf(site, 'acme-supply.com'), crypto);
    expect(res).toEqual({ ok: true, file });
  });

  it('refuses text that is not the file: not JSON, not an object, a missing, extra or mistyped field', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const want = expectOf(site, 'acme-supply.com');
    const bad: string[] = [
      '',
      'not json',
      'null',
      '[]',
      '"text"',
      '{}',
      edited(file, { sig: undefined }),
      edited(file, { extra: 'x' }),
      edited(file, { v: 2 }),
      edited(file, { kind: 'veil-head' }),
      edited(file, { signKey: 'zz' + file.signKey.slice(2) }),
      edited(file, { sealKey: file.sealKey.toUpperCase() }),
      edited(file, { sig: file.sig.slice(2) }),
      edited(file, { org: 7 }),
      edited(file, { domain: 'Acme-Supply.com' }), // the file must already be in normal form
    ];
    for (const text of bad) expect(refusal(checkIdentityFile(text, want, crypto)), text).toBe('malformed');
  });

  it('refuses a file that is about another domain', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    expect(refusal(checkIdentityFile(identityFileText(file), expectOf(site, 'other.com'), crypto))).toBe('wrong-domain');
  });

  it('refuses keys other than the ones the checker is pairing with (a replaced invitation)', () => {
    const real = newSite();
    const attacker = newSite();
    const file = fileFor(real, 'acme-supply.com');
    const text = identityFileText(file);
    expect(refusal(checkIdentityFile(text, expectOf(attacker, 'acme-supply.com'), crypto))).toBe('wrong-keys');
    expect(
      refusal(checkIdentityFile(text, { ...expectOf(real, 'acme-supply.com'), sealKey: attacker.sealKey }, crypto)),
    ).toBe('wrong-keys');
  });

  it('refuses an organisation id or a fingerprint that the keys do not give', () => {
    const site = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const want = expectOf(site, 'acme-supply.com');
    expect(refusal(checkIdentityFile(edited(file, { org: 'a'.repeat(32) }), want, crypto))).toBe('org-mismatch');
    expect(refusal(checkIdentityFile(edited(file, { fingerprint: '0'.repeat(16) }), want, crypto))).toBe(
      'fingerprint-mismatch',
    );
  });

  it('refuses a signature from another key, a flipped signature, and a copy re-addressed to another domain', () => {
    const site = newSite();
    const other = newSite();
    const file = fileFor(site, 'acme-supply.com');
    const want = expectOf(site, 'acme-supply.com');
    const foreign = fileFor({ ...other, signKey: site.signKey, sealKey: site.sealKey }, 'acme-supply.com');
    expect(refusal(checkIdentityFile(identityFileText(foreign), want, crypto))).toBe('bad-signature');
    const flipped = `${file.sig.startsWith('0') ? '1' : '0'}${file.sig.slice(1)}`;
    expect(refusal(checkIdentityFile(edited(file, { sig: flipped }), want, crypto))).toBe('bad-signature');
    // Mallory serves Acme's public file on his own domain with the domain edited: the signature no longer matches.
    expect(
      refusal(checkIdentityFile(edited(file, { domain: 'mallory.com' }), expectOf(site, 'mallory.com'), crypto)),
    ).toBe('bad-signature');
  });

  it('never throws, whatever it is given', async () => {
    const site = newSite();
    const want = expectOf(site, 'acme-supply.com');
    await fc.assert(
      fc.property(fc.string(), (s) => {
        expect(checkIdentityFile(s, want, crypto).ok).toBe(false);
      }),
      { numRuns: 300 },
    );
    await fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        expect(checkIdentityFile(JSON.stringify(v), want, crypto).ok).toBe(false);
      }),
      { numRuns: 300 },
    );
  });
});

describe('domain check reasons travel from the backend to the screen as a rule name in an error message', () => {
  it('reads back every reason it writes, whatever surrounds it', () => {
    expect(DOMAIN_CHECK_REASONS.length).toBe(11);
    for (const r of DOMAIN_CHECK_REASONS) {
      expect(domainCheckReasonOf(domainCheckMessage(r))).toBe(r);
      expect(domainCheckReasonOf(`Error: ${domainCheckMessage(r)} (while confirming)`)).toBe(r);
    }
  });

  it('reads nothing from a message that is not one, or names a reason it does not know', () => {
    for (const m of ['', 'pairing: unknown partner', 'domain-check:', 'domain-check:nonsense', 'domain-check: wrong-keys']) {
      expect(domainCheckReasonOf(m), m).toBeUndefined();
    }
  });

  it('every reason the file check can give is one of them', () => {
    const refusals: IdentityRefusal[] = ['malformed', 'wrong-domain', 'wrong-keys', 'org-mismatch', 'fingerprint-mismatch', 'bad-signature'];
    for (const r of refusals) expect(DOMAIN_CHECK_REASONS).toContain(r);
  });
});
