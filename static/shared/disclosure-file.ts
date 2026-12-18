// The event file (P1 single-event disclosure, D-65): what the data owner downloads for an auditor, and the check the
// auditor runs on it in a browser. Pure apart from the hash and signature functions it imports; no backend, no network,
// so the check works on a file from any company's site. The key in the file is only a claim: the verdict names the site id
// it hashes to, and the reader compares that with an id they got from the company by another route.
import {
  canonicalJson,
  checkLeafDisclosure,
  headSigningFields,
  packLeaf,
  parseDisclosureFile,
  type DisclosureFile,
  type DisclosureRejection,
  type Head,
  type LeafDisclosure,
} from '@veil/core';
import { hashNode, hashPackedLeaf, orgIdOf, sha248, unhex, utf8, verify } from '@veil/crypto';

/** The text of the file: the disclosure and the public key its head is signed with. */
export const disclosureFileText = (d: LeafDisclosure, signKey: string): string =>
  JSON.stringify({ v: 1, signKey, head: d.head, leaf: d.leaf, inclusion: d.inclusion }, null, 2);

export type FileVerdict =
  | { ok: true; file: DisclosureFile; org: string }
  // `invalid`: not an event file. `wrong-key`: the key does not hash to the site id on the head.
  | { ok: false; reason: 'invalid' | 'wrong-key' | DisclosureRejection };

/** True if `head.sig` is an Ed25519 signature by `signKey` over the head's signed fields. Never throws. */
function headSigned(signKey: string, head: Head): boolean {
  try {
    return verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKey));
  } catch {
    return false;
  }
}

/** Reads a file's text and checks it, cheapest first. Never throws. */
export function checkDisclosureText(text: string): FileVerdict {
  const file = parseDisclosureFile(text);
  if (file === undefined) return { ok: false, reason: 'invalid' };
  let org: string;
  try {
    org = orgIdOf(unhex(file.signKey));
  } catch {
    return { ok: false, reason: 'wrong-key' };
  }
  if (org !== file.head.org) return { ok: false, reason: 'wrong-key' };
  const res = checkLeafDisclosure(file, {
    leafHash: (leaf) => hashPackedLeaf(packLeaf(leaf, sha248)),
    hashNode,
    headTrusted: (head) => headSigned(file.signKey, head),
  });
  return res.ok ? { ok: true, file, org } : { ok: false, reason: res.reason };
}
