// Domain-bound identity (P1, roadmap §2.2 #8; design-doc §13.3, flow §1.3). A site signs one short statement saying
// "this domain, these keys". The owner publishes it at `https://<domain>/.well-known/veil-identity.json`; a partner who
// was told the domain fetches the file and compares it with the keys it is about to trust. The fetch is I/O and lives in
// the backend (`src/state/domain.ts`); this file is the pure part: the shape, the bytes that are signed, and the check.
//
// What a passing check shows: whoever serves that file at that domain, over HTTPS, at the time of the fetch, holds the
// private key and says these keys are theirs. It shows control of the domain's web server, nothing more. It does not say who
// the people behind the domain are, and it says nothing about later.
import { FINGERPRINT_CHARS } from '../config';
import type { OrgId } from '../types/partner';
import { canonicalJson } from '../util/canonical-json';

export const IDENTITY_KIND = 'veil-identity';
/** The one path a partner will ask for, on the root of the domain (RFC 8615 well-known URI). */
export const IDENTITY_FILE_PATH = '/.well-known/veil-identity.json';

/** What the site signs. Every field is covered by the signature; the file may carry no other field. */
export interface IdentityStatement {
  v: 1;
  kind: typeof IDENTITY_KIND;
  domain: string; // lower-case ASCII host name, as `normalizeDomain` returns it
  org: OrgId;
  signKey: string; // Ed25519 public key, hex: the key that made `sig`
  sealKey: string; // X25519 public key, hex
  fingerprint: string; // what people compare out of band; the check recomputes it from the two keys
}

/** The published file: the statement and Ed25519 over `identitySigningText(statement)`, hex. */
export interface IdentityFile extends IdentityStatement {
  sig: string;
}

export type IdentityFields = Omit<IdentityStatement, 'v' | 'kind'>;

/** Hashing and signature checking come from packages/crypto; core only says in what order they are used. */
export interface IdentityCrypto {
  /** OrgId of a signing key (hex of the first 16 bytes of SHA-256). */
  orgOf(signKeyHex: string): string;
  /** The fingerprint of the two public keys. */
  fingerprintOf(signKeyHex: string, sealKeyHex: string): string;
  /** Ed25519 check of `sigHex` over the UTF-8 bytes of `text`. Returns false, never throws, on a bad signature. */
  verify(sigHex: string, text: string, signKeyHex: string): boolean;
}

export type IdentityRefusal =
  | 'malformed' // not JSON, not exactly the fields above, or a field in the wrong form
  | 'wrong-domain' // the file is about another domain
  | 'wrong-keys' // the keys are not the ones the checker is about to trust
  | 'org-mismatch' // the organisation id is not the one the signing key gives
  | 'fingerprint-mismatch' // the fingerprint is not the one the two keys give
  | 'bad-signature';

export type IdentityCheck = { ok: true; file: IdentityFile } | { ok: false; reason: IdentityRefusal };

/** Every way a domain check can fail: the file's own refusals, and what went wrong before there was a file to judge. */
export type DomainCheckReason =
  | IdentityRefusal
  | 'bad-domain' // not a public host name in the form `normalizeDomain` accepts: nothing was fetched
  | 'unavailable' // this build may not make the request (no approved egress): nothing was fetched
  | 'not-found' // the web server answered 404
  | 'unreachable' // no answer, a refused or timed-out connection, a redirect, or any other status
  | 'too-large'; // the answer is longer than the file can be

const REASONS: Record<DomainCheckReason, true> = {
  malformed: true,
  'wrong-domain': true,
  'wrong-keys': true,
  'org-mismatch': true,
  'fingerprint-mismatch': true,
  'bad-signature': true,
  'bad-domain': true,
  unavailable: true,
  'not-found': true,
  unreachable: true,
  'too-large': true,
};
/** Exhaustive by construction: a reason added to the union without a row above is a compile error. */
export const DOMAIN_CHECK_REASONS: readonly DomainCheckReason[] = Object.freeze(Object.keys(REASONS) as DomainCheckReason[]);

const MESSAGE_MARK = 'domain-check:';

/**
 * The message of the error a failed check throws, and `domainCheckReasonOf` reads it back. An error crosses from the backend
 * to the screen as text only, so the reason travels as a rule name and the screen words it (no sentence is written in the
 * backend). Anything else in the message is ignored.
 */
export const domainCheckMessage = (reason: DomainCheckReason): string => `pairing: ${MESSAGE_MARK}${reason}`;

export function domainCheckReasonOf(message: string): DomainCheckReason | undefined {
  const at = message.indexOf(MESSAGE_MARK);
  if (at < 0) return undefined;
  const word = /^[a-z-]+/.exec(message.slice(at + MESSAGE_MARK.length))?.[0] ?? '';
  return DOMAIN_CHECK_REASONS.find((r) => r === word);
}

// --- domain -------------------------------------------------------------------------------------------------------------

const MAX_DOMAIN_CHARS = 253; // DNS limit for a whole name
const LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/; // DNS limit of 63 characters for one label
/** Names that are never a public web site. A name that merely resolves to a private address cannot be told from its text. */
const RESERVED_LAST_LABEL: ReadonlySet<string> = new Set(['localhost', 'local', 'internal', 'lan', 'arpa']);

/**
 * The domain in the one form that is signed and fetched: lower case, ASCII letters, digits and hyphens, at least two
 * labels. Anything else is `undefined`: a port, a path, a user name, an address (the last label of an IPv4 address is all
 * digits, and no top-level domain is), a name that is never public, or non-ASCII (give the `xn--` form). The strictness is
 * what keeps a typed value from steering the fetch anywhere but the web site of that name.
 */
export function normalizeDomain(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  let d = input.trim().toLowerCase();
  if (d.endsWith('.')) d = d.slice(0, -1);
  if (d.length === 0 || d.length > MAX_DOMAIN_CHARS) return undefined;
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l))) return undefined;
  const last = labels[labels.length - 1] ?? '';
  // A URL parser reads a host that ends in a number as an IPv4 address, and a number is decimal, octal or `0x` hex
  // (`10.0.0.0x1` is 10.0.0.1), so a last label of `0x` and hex digits is refused as well as one of decimal digits.
  if (/^([0-9]+|0x[0-9a-f]*)$/.test(last) || RESERVED_LAST_LABEL.has(last)) return undefined;
  return d;
}

/** Where a partner looks. `domain` must come from `normalizeDomain`. */
export const identityFileUrl = (domain: string): string => `https://${domain}${IDENTITY_FILE_PATH}`;

// --- the statement ------------------------------------------------------------------------------------------------------

/** Canonical JSON of every field except `sig` (constraints §4: sorted keys, no whitespace). The bytes that are signed. */
export function identitySigningText(s: IdentityStatement): string {
  const { v, kind, domain, org, signKey, sealKey, fingerprint } = s;
  return canonicalJson({ v, kind, domain, org, signKey, sealKey, fingerprint });
}

/** Builds and signs a statement. `signText` signs the UTF-8 bytes of the text it gets and returns the signature in hex. */
export function buildIdentityFile(fields: IdentityFields, signText: (text: string) => string): IdentityFile {
  if (normalizeDomain(fields.domain) !== fields.domain) throw new RangeError('identity: the domain is not in normal form');
  const statement: IdentityStatement = { v: 1, kind: IDENTITY_KIND, ...fields };
  return { ...statement, sig: signText(identitySigningText(statement)) };
}

/** The file as a person publishes it: readable JSON, `sig` last, ending with a newline. */
export function identityFileText(file: IdentityFile): string {
  const { v, kind, domain, org, signKey, sealKey, fingerprint, sig } = file;
  return `${JSON.stringify({ v, kind, domain, org, signKey, sealKey, fingerprint, sig }, null, 2)}\n`;
}

// --- the check ----------------------------------------------------------------------------------------------------------

const FIELDS = ['v', 'kind', 'domain', 'org', 'signKey', 'sealKey', 'fingerprint', 'sig'] as const;
const HEX = (n: number): RegExp => new RegExp(`^[0-9a-f]{${n}}$`);
const ORG_RE = HEX(32);
const KEY_RE = HEX(64);
const SIG_RE = HEX(128);
const FINGERPRINT_RE = HEX(FINGERPRINT_CHARS);

function asIdentityFile(text: string): IdentityFile | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).length !== FIELDS.length || !FIELDS.every((f) => f in r)) return undefined;
  const { v, kind, domain, org, signKey, sealKey, fingerprint, sig } = r;
  const strings = [domain, org, signKey, sealKey, fingerprint, sig];
  if (v !== 1 || kind !== IDENTITY_KIND || !strings.every((x) => typeof x === 'string')) return undefined;
  if (normalizeDomain(domain) !== domain) return undefined; // a file must already be in normal form
  if (!ORG_RE.test(org as string) || !KEY_RE.test(signKey as string) || !KEY_RE.test(sealKey as string)) return undefined;
  if (!FINGERPRINT_RE.test(fingerprint as string) || !SIG_RE.test(sig as string)) return undefined;
  return r as unknown as IdentityFile;
}

const no = (reason: IdentityRefusal): IdentityCheck => ({ ok: false, reason });

/**
 * Checks the text found at `identityFileUrl(expected.domain)` against the keys the caller is about to trust. Cheap checks
 * first, the signature last; the first failure is the answer. Never throws.
 *
 * The signature is what stops a copy: Acme's file served from mallory.com, with `domain` edited, no longer verifies, and
 * left unedited it names the wrong domain. The comparison with `expected` is what stops a replaced invitation: a file that
 * lists other keys than the ones the invitation led to is refused.
 */
export function checkIdentityFile(
  text: string,
  expected: { domain: string; signKey: string; sealKey: string },
  ops: IdentityCrypto,
): IdentityCheck {
  const file = asIdentityFile(text);
  if (file === undefined) return no('malformed');
  if (file.domain !== expected.domain) return no('wrong-domain');
  if (file.signKey !== expected.signKey || file.sealKey !== expected.sealKey) return no('wrong-keys');
  if (file.org !== ops.orgOf(file.signKey)) return no('org-mismatch');
  if (file.fingerprint !== ops.fingerprintOf(file.signKey, file.sealKey)) return no('fingerprint-mismatch');
  const { sig, ...statement } = file;
  if (!ops.verify(sig, identitySigningText(statement), file.signKey)) return no('bad-signature');
  return { ok: true, file };
}
