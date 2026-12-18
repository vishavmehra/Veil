// The identity file of a Veil site (roadmap §2.2 #8): the short signed statement "this domain, these keys" that a partner
// looks up at https://<domain>/.well-known/veil-identity.json instead of comparing fingerprints by hand.
//
//   node scripts/identity-file.mjs make --domain acme-supply.com --seal-key <64 hex> > veil-identity.json
//        (the 32-byte Ed25519 seed, hex, comes from the variable VEIL_SIGN_SEED, or the one named by --seed-env)
//   node scripts/identity-file.mjs check https://acme-supply.com/.well-known/veil-identity.json [--fingerprint <16 hex>]
//   node scripts/identity-file.mjs check ./veil-identity.json
//
// A real Veil site cannot use `make`: its signing key lives in the Forge secret store and is never exported. For a site, the
// Veil page (Partners, "Create invitation", with your domain) returns the signed file; publish that, then run `check` on
// the published address to see what a partner will see. `make` is for a key you hold yourself: tests, demos, a second site.
//
// No dependencies: Node's own crypto signs and verifies Ed25519. Three small rules of packages/core are repeated here
// (domain form, signed text, organisation id and fingerprint); test/scripts/identity-file.test.ts proves the copies agree.
// The seed is read from the environment and is never printed. `check` is advisory: the app does its own check.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const WELL_KNOWN = '/.well-known/veil-identity.json';
const FINGERPRINT_CHARS = 16; // packages/core/src/config.ts
const FIELDS = ['v', 'kind', 'domain', 'org', 'signKey', 'sealKey', 'fingerprint', 'sig'];
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex'); // + 32-byte seed
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex'); // + 32-byte public key
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED_LAST_LABEL = new Set(['localhost', 'local', 'internal', 'lan', 'arpa']);
const hexOf = (n) => new RegExp(`^[0-9a-f]{${n}}$`);
const USAGE = [
  'usage: node scripts/identity-file.mjs make --domain <domain> --seal-key <64 hex> [--seed-env <variable>]',
  '       node scripts/identity-file.mjs check <https://domain/.well-known/veil-identity.json | path> [--fingerprint <16 hex>]',
];

const sha256 = (data) => createHash('sha256').update(data).digest();

/** packages/core/src/identity/statement.ts `normalizeDomain`. */
export function normalizeDomain(input) {
  if (typeof input !== 'string') return undefined;
  let d = input.trim().toLowerCase();
  if (d.endsWith('.')) d = d.slice(0, -1);
  if (d.length === 0 || d.length > 253) return undefined;
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return undefined;
  const last = labels[labels.length - 1];
  if (/^[0-9]+$/.test(last) || RESERVED_LAST_LABEL.has(last)) return undefined;
  return d;
}

/** Canonical JSON of the statement (sorted keys, no whitespace); every value is a string or the number 1. */
const signingText = (s) =>
  JSON.stringify(Object.fromEntries(['domain', 'fingerprint', 'kind', 'org', 'sealKey', 'signKey', 'v'].map((k) => [k, s[k]])));
const orgOf = (signKey) => sha256(Buffer.from(signKey, 'hex')).subarray(0, 16).toString('hex');
const fingerprintOf = (signKey, sealKey) =>
  sha256(Buffer.from(`${signKey}:${sealKey}`, 'utf8')).toString('hex').slice(0, FINGERPRINT_CHARS);

function make(argvFlags, env, log, warn) {
  const domain = normalizeDomain(argvFlags['--domain']);
  const sealKey = argvFlags['--seal-key'];
  const seedVar = argvFlags['--seed-env'] ?? 'VEIL_SIGN_SEED';
  const seed = env[seedVar];
  if (domain === undefined) return fail(warn, 'the domain must be a public host name such as acme-supply.com (no port, path or address)');
  if (typeof sealKey !== 'string' || !hexOf(64).test(sealKey)) return fail(warn, '--seal-key must be 64 lower-case hex characters');
  if (typeof seed !== 'string' || !hexOf(64).test(seed)) return fail(warn, `${seedVar} must hold the 32-byte Ed25519 seed as 64 hex characters`);
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed, 'hex')]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(key).export({ format: 'der', type: 'spki' });
  const signKey = spki.subarray(spki.length - 32).toString('hex');
  const statement = { v: 1, kind: 'veil-identity', domain, org: orgOf(signKey), signKey, sealKey, fingerprint: fingerprintOf(signKey, sealKey) };
  const file = { ...statement, sig: sign(null, Buffer.from(signingText(statement), 'utf8'), key).toString('hex') };
  warn(`Publish this at https://${domain}${WELL_KNOWN} (served as-is over https, no redirect), then run: check <that address>`);
  log(JSON.stringify(file, null, 2));
  return 0;
}

/** The same order of checks as core's `checkIdentityFile`, minus the comparison with keys held (the script holds none). */
function verifyFile(text, expectedDomain) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'malformed';
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'malformed';
  if (Object.keys(raw).length !== FIELDS.length || !FIELDS.every((f) => f in raw)) return 'malformed';
  const { v, kind, domain, org, signKey, sealKey, fingerprint, sig } = raw;
  const strings = [domain, org, signKey, sealKey, fingerprint, sig];
  if (v !== 1 || kind !== 'veil-identity' || !strings.every((x) => typeof x === 'string')) return 'malformed';
  if (normalizeDomain(domain) !== domain) return 'malformed';
  if (!hexOf(32).test(org) || !hexOf(64).test(signKey) || !hexOf(64).test(sealKey)) return 'malformed';
  if (!hexOf(FINGERPRINT_CHARS).test(fingerprint) || !hexOf(128).test(sig)) return 'malformed';
  if (expectedDomain !== undefined && domain !== expectedDomain) return 'wrong-domain';
  if (org !== orgOf(signKey)) return 'org-mismatch';
  if (fingerprint !== fingerprintOf(signKey, sealKey)) return 'fingerprint-mismatch';
  const pub = createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(signKey, 'hex')]), format: 'der', type: 'spki' });
  try {
    if (verify(null, Buffer.from(signingText(raw), 'utf8'), pub, Buffer.from(sig, 'hex'))) return { domain, fingerprint, org };
  } catch {
    // a malformed signature is just a bad one
  }
  return 'bad-signature';
}

async function check(target, flags, { fetch, readFile, log, warn }) {
  let text;
  let expectedDomain;
  if (/^https?:\/\//i.test(target)) {
    let url;
    try {
      url = new URL(target);
    } catch {
      return fail(warn, 'that is not an address');
    }
    const host = normalizeDomain(url.hostname);
    if (url.protocol !== 'https:' || host === undefined || host !== url.hostname || url.port !== '' || url.username !== '' || url.password !== '' || url.pathname !== WELL_KNOWN || url.search !== '' || url.hash !== '') {
      return fail(warn, `the address must be https://<domain>${WELL_KNOWN}, with a public host name and nothing after the path`);
    }
    expectedDomain = host;
    try {
      const res = await fetch(url.href, { method: 'GET', redirect: 'error', headers: { Accept: 'application/json' } });
      if (res.status !== 200) {
        warn(`FAIL: the web server answered ${res.status}`);
        return 1;
      }
      text = await res.text();
    } catch {
      warn('FAIL: could not read the address (no answer, or it redirects)');
      return 1;
    }
  } else {
    try {
      text = readFile(target);
    } catch {
      warn('FAIL: could not read that file');
      return 1;
    }
  }
  const result = verifyFile(text, expectedDomain);
  if (typeof result === 'string') {
    warn(`FAIL: ${result}`);
    return 1;
  }
  const want = flags['--fingerprint'];
  if (want !== undefined && want !== result.fingerprint) {
    warn(`FAIL: fingerprint-mismatch: the file says ${result.fingerprint}, you gave ${want}`);
    return 1;
  }
  log('OK: the file is signed by the key it lists.');
  log(`domain       ${result.domain}`);
  log(`fingerprint  ${result.fingerprint}`);
  log("This shows control of that domain's web server when you ran this, nothing more. Compare the fingerprint with the Veil page.");
  return 0;
}

function fail(warn, message) {
  warn(`error: ${message}`);
  return 2;
}

/** `argv` without node and the script. Returns the exit code. `fetch`, `readFile` and `env` are passed in so tests need no network, disk or secrets. */
export async function run({ argv, env, fetch, readFile, log, warn }) {
  const [command, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--')) flags[a] = rest[++i];
    else positional.push(a);
  }
  if (command === 'make') return make(flags, env, log, warn);
  if (command === 'check' && positional.length === 1) return check(positional[0], flags, { fetch, readFile, log, warn });
  for (const line of USAGE) warn(line);
  return 2;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({
    argv: process.argv.slice(2),
    env: process.env,
    fetch: globalThis.fetch,
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    log: console.log,
    warn: console.error,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
