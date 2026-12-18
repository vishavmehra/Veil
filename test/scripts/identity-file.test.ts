// scripts/identity-file.mjs (roadmap §2.2 #8): prints the identity file for a domain from a key the caller holds, and checks
// a published file. It repeats three small rules of core in plain JavaScript (the script has no dependencies and Node cannot
// load the TypeScript packages), so most of this file is the proof that the copies agree: the file the script signs is
// byte for byte the file core builds, and the script accepts what core builds and refuses what core refuses.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FINGERPRINT_CHARS,
  buildIdentityFile,
  identityFileText,
  normalizeDomain as coreNormalize,
} from '@veil/core';
import { generateSealKey, generateSigningKey, hex, orgIdOf, publicKeyOf, sha256Hex, sign, utf8 } from '@veil/crypto';
import { normalizeDomain, run } from '../../scripts/identity-file.mjs';

const DOMAIN = 'acme-supply.com';
const URL_OF = `https://${DOMAIN}/.well-known/veil-identity.json`;
const signing = generateSigningKey();
const seed = hex(signing.secretKey);
const sealKey = hex(generateSealKey().publicKey);
const signKey = hex(publicKeyOf(signing.secretKey));
const fingerprint = sha256Hex(`${signKey}:${sealKey}`).slice(0, FINGERPRINT_CHARS);

/** What core builds for the same key: the reference the script has to match. */
const coreText = identityFileText(
  buildIdentityFile(
    { domain: DOMAIN, org: orgIdOf(publicKeyOf(signing.secretKey)), signKey, sealKey, fingerprint },
    (text) => hex(sign(utf8(text), signing.secretKey)),
  ),
);

interface Out {
  code: number;
  out: string[];
  err: string[];
  fetched: { url: string; init: RequestInit }[];
}
async function exec(
  argv: string[],
  opts: {
    env?: Record<string, string | undefined>;
    files?: Record<string, string>;
    reply?: { status: number; text: string } | Error;
  } = {},
): Promise<Out> {
  const o: Out = { code: -1, out: [], err: [], fetched: [] };
  o.code = await run({
    argv,
    env: opts.env ?? {},
    log: (l) => o.out.push(l),
    warn: (l) => o.err.push(l),
    readFile: (p) => {
      const f = opts.files?.[p];
      if (f === undefined) throw new Error(`ENOENT ${p}`);
      return f;
    },
    fetch: async (url, init) => {
      o.fetched.push({ url, init });
      if (opts.reply instanceof Error) throw opts.reply;
      const r = opts.reply ?? { status: 200, text: coreText };
      return { status: r.status, text: async () => r.text } as unknown as Response;
    },
  });
  return o;
}
const make = (extra: string[] = [], env: Record<string, string | undefined> = { VEIL_SIGN_SEED: seed }) =>
  exec(['make', '--domain', DOMAIN, '--seal-key', sealKey, ...extra], { env });

describe('make', () => {
  it('prints exactly the file core builds for the same key, and only that on stdout', async () => {
    const r = await make();
    expect(r.code).toBe(0);
    expect(`${r.out.join('\n')}\n`).toBe(coreText);
    expect(r.err.join('\n')).toMatch(/\.well-known\/veil-identity\.json/);
  });

  it('normalises the domain the way core does', async () => {
    const r = await exec(['make', '--domain', ' Acme-Supply.COM. ', '--seal-key', sealKey], { env: { VEIL_SIGN_SEED: seed } });
    expect(`${r.out.join('\n')}\n`).toBe(coreText);
  });

  it('reads the seed from the named variable only, and never prints it', async () => {
    const r = await make(['--seed-env', 'MY_SEED'], { MY_SEED: seed });
    expect(r.code).toBe(0);
    expect([...r.out, ...r.err].join('\n')).not.toContain(seed);
    const missing = await make([], {});
    expect(missing.code).toBe(2);
    expect([...missing.out, ...missing.err].join('\n')).toMatch(/VEIL_SIGN_SEED/);
  });

  it.each([
    ['a seed of the wrong length', { VEIL_SIGN_SEED: seed.slice(2) }],
    ['a seed that is not hex', { VEIL_SIGN_SEED: `zz${seed.slice(2)}` }],
  ])('refuses %s without printing it', async (_n, env) => {
    const r = await make([], env);
    expect(r.code).toBe(2);
    expect(r.out).toEqual([]);
    expect([...r.out, ...r.err].join('\n')).not.toContain(env.VEIL_SIGN_SEED);
  });

  it('refuses a domain that is not a public host name, and a seal key that is not 64 hex characters', async () => {
    for (const bad of ['localhost', 'https://acme-supply.com', '10.0.0.1', '']) {
      expect((await exec(['make', '--domain', bad, '--seal-key', sealKey], { env: { VEIL_SIGN_SEED: seed } })).code).toBe(2);
    }
    expect((await exec(['make', '--domain', DOMAIN, '--seal-key', 'abcd'], { env: { VEIL_SIGN_SEED: seed } })).code).toBe(2);
  });
});

describe('check', () => {
  it('accepts a file on disk that core built, and shows what a person compares', async () => {
    const r = await exec(['check', 'veil-identity.json'], { files: { 'veil-identity.json': coreText } });
    expect(r.code).toBe(0);
    expect(r.out.join('\n')).toContain(fingerprint);
    expect(r.out.join('\n')).toContain(DOMAIN);
  });

  it('accepts what make printed', async () => {
    const printed = `${(await make()).out.join('\n')}\n`;
    expect((await exec(['check', 'f.json'], { files: { 'f.json': printed } })).code).toBe(0);
  });

  it('fetches the one well-known URL with a plain GET, and the domain in the file must be that host', async () => {
    const r = await exec(['check', URL_OF]);
    expect(r.code).toBe(0);
    expect(r.fetched).toHaveLength(1);
    expect(r.fetched[0]?.url).toBe(URL_OF);
    expect(r.fetched[0]?.init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(r.fetched[0]?.init.body).toBeUndefined();
    const other = await exec(['check', 'https://other.org/.well-known/veil-identity.json']);
    expect(other.code).toBe(1);
    expect(other.out.join('\n') + other.err.join('\n')).toMatch(/wrong-domain/);
  });

  it('fetches nothing for an address that is not the well-known file of a public host name over https', async () => {
    for (const bad of [
      'http://acme-supply.com/.well-known/veil-identity.json',
      'https://acme-supply.com:8443/.well-known/veil-identity.json',
      'https://acme-supply.com/other.json',
      'https://acme-supply.com/.well-known/veil-identity.json?x=1',
      'https://user@acme-supply.com/.well-known/veil-identity.json',
      'https://localhost/.well-known/veil-identity.json',
      'https://10.0.0.1/.well-known/veil-identity.json',
    ]) {
      const r = await exec(['check', bad]);
      expect(r.code, bad).toBe(2);
      expect(r.fetched, bad).toEqual([]);
    }
  });

  it('fails on a missing file, a web server error, a failed connection, and a file that was edited', async () => {
    expect((await exec(['check', 'nope.json'])).code).toBe(1);
    expect((await exec(['check', URL_OF], { reply: { status: 404, text: '' } })).code).toBe(1);
    expect((await exec(['check', URL_OF], { reply: new Error('boom') })).code).toBe(1);
    const edited = JSON.stringify({ ...JSON.parse(coreText), fingerprint: '0'.repeat(FINGERPRINT_CHARS) });
    const r = await exec(['check', 'f.json'], { files: { 'f.json': edited } });
    expect(r.code).toBe(1);
    expect(r.out.join('\n') + r.err.join('\n')).toMatch(/fingerprint-mismatch/);
    const flipped = JSON.parse(coreText) as { sig: string };
    flipped.sig = `${flipped.sig.startsWith('0') ? '1' : '0'}${flipped.sig.slice(1)}`;
    const s = await exec(['check', 'f.json'], { files: { 'f.json': JSON.stringify(flipped) } });
    expect(s.code).toBe(1);
    expect(s.out.join('\n') + s.err.join('\n')).toMatch(/bad-signature/);
  });

  it('compares the fingerprint the person read on the Veil page when asked to', async () => {
    const files = { 'f.json': coreText };
    expect((await exec(['check', 'f.json', '--fingerprint', fingerprint], { files })).code).toBe(0);
    expect((await exec(['check', 'f.json', '--fingerprint', '0'.repeat(FINGERPRINT_CHARS)], { files })).code).toBe(1);
  });
});

describe('usage', () => {
  it('exits 2 with a usage line for no command or an unknown one', async () => {
    for (const argv of [[], ['frobnicate'], ['check']]) {
      const r = await exec(argv);
      expect(r.code).toBe(2);
      expect(r.err.join('\n')).toMatch(/usage/i);
    }
  });
});

describe('the script and core agree on what a domain is', () => {
  const table = [
    'Acme-Supply.COM', ' acme-supply.com. ', 'a.b.c.example.org', 'xn--bcher-kva.example', '', 'localhost', 'acme', 'acme.local',
    '10.0.0.1', '1.2.3.4.', 'https://acme-supply.com', 'acme-supply.com/x', 'acme-supply.com:8443', 'user@acme-supply.com',
    'acme..com', '-acme.com', 'acme-.com', 'bücher.example', `${'a'.repeat(64)}.com`, `${'a.'.repeat(130)}com`, 'x.arpa', 'x.lan',
  ];
  it.each(table)('on %j', (input) => {
    expect(normalizeDomain(input)).toBe(coreNormalize(input));
  });

  it('on any string', async () => {
    await fc.assert(fc.property(fc.string(), (s) => normalizeDomain(s) === coreNormalize(s)), { numRuns: 2000 });
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-zA-Z0-9.\-: /@]{0,40}$/), (s) => normalizeDomain(s) === coreNormalize(s)),
      { numRuns: 2000 },
    );
  });
});
