// This site's identity: an Ed25519 signing key, an X25519 sealing key and a salt for hashing account ids, created on
// first use and kept in the Forge secret store (technical-doc §7.2). Nothing here logs or returns a private key.
import { FINGERPRINT_CHARS, canonicalJson, headSigningFields, type Head, type OrgId } from '@veil/core';
import {
  generateSealKey,
  generateSigningKey,
  hex,
  orgIdOf,
  publicKeyOf,
  randomSaltHex,
  sha256Hex,
  sign,
  unhex,
  utf8,
  type SealKey,
  type SigningKey,
} from '@veil/crypto';
import type { Deps } from '../deps';
import { K } from './keys';

export interface SiteIdentity {
  sign: SigningKey;
  seal: SealKey;
  org: OrgId;
  signKeyHex: string;
  sealKeyHex: string;
  /** Hex salt mixed into hashed account ids in log leaves. */
  salt: string;
  fingerprint: string;
}

/** Sixteen hex characters over both public keys, compared by people out of band (flow §1.3). */
export function fingerprintOf(signKeyHex: string, sealKeyHex: string): string {
  return sha256Hex(`${signKeyHex}:${sealKeyHex}`).slice(0, FINGERPRINT_CHARS);
}

async function loadOrCreate(deps: Deps, name: string, make: () => string): Promise<string> {
  const have = await deps.secrets.get(name);
  if (have !== undefined) return have;
  // Two first calls must not each invent a key: the creator wins and the loser reads the winner's.
  await deps.secrets.createIfAbsent(name, make());
  const made = await deps.secrets.get(name);
  if (made === undefined) throw new Error('identity: could not create the site key');
  return made;
}

export async function siteIdentity(deps: Deps): Promise<SiteIdentity> {
  const signSecret = unhex(
    await loadOrCreate(deps, K.signSecret, () => hex(generateSigningKey(deps.rand).secretKey)),
  );
  const sealSecret = unhex(
    await loadOrCreate(deps, K.sealSecret, () => hex(generateSealKey(deps.rand).secretKey)),
  );
  const salt = await loadOrCreate(deps, K.saltSecret, () => randomSaltHex(deps.rand));
  const signPublic = publicKeyOf(signSecret);
  // `generateSealKey` derives the public half from the 32 bytes it is handed; handing it the stored secret gives the pair back.
  const seal = generateSealKey(() => sealSecret);
  const signKeyHex = hex(signPublic);
  const sealKeyHex = hex(seal.publicKey);
  return {
    sign: { secretKey: signSecret, publicKey: signPublic },
    seal,
    org: orgIdOf(signPublic),
    signKeyHex,
    sealKeyHex,
    salt,
    fingerprint: fingerprintOf(signKeyHex, sealKeyHex),
  };
}

/** Signs a head: Ed25519 over the canonical JSON of its signed fields (technical-doc §3.5). */
export function signHead(id: SiteIdentity, head: Omit<Head, 'sig'>): Head {
  const text = canonicalJson(headSigningFields({ ...head, sig: '' }));
  return { ...head, sig: hex(sign(utf8(text), id.sign.secretKey)) };
}
