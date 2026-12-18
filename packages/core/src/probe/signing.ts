// What a probe's signature covers (technical-doc §3.2: "Ed25519 signature over (id, text, schemaId)").
// One function, so the sender's backend, the receiver's backend and the browser's repeat check sign and verify
// the same bytes. Pure: the signing itself is done by packages/crypto.
import type { Probe } from '../types/probe';
import { canonicalJson } from '../util/canonical-json';

/** Canonical JSON of exactly `id`, `text` and `schemaId`; `sender` and `sig` are not part of it. */
export function probeSigningText(probe: Pick<Probe, 'id' | 'text' | 'schemaId'>): string {
  const { id, text, schemaId } = probe;
  return canonicalJson({ id, text, schemaId });
}
