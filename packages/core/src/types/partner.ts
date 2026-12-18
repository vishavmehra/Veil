// technical-doc §3.7: Partners and envelopes.
import type { Head } from './log';

/** technical-doc §3.7. Hex of the first 16 bytes of SHA-256 of the signing public key. */
export type OrgId = string;

/** technical-doc §3.7 */
export interface Partner {
  id: OrgId;
  name: string;
  inboundUrl: string;
  signKey: string; // Ed25519 public key, hex
  sealKey: string; // X25519 public key, hex
  pinnedHead?: Head;
  lastSeqIn: number;
  lastSeqOut: number;
  state: 'pending' | 'active' | 'suspended';
}

/** technical-doc §3.7 */
export interface Envelope {
  v: 1;
  id: string; // ULID
  from: OrgId;
  to: OrgId;
  seq: number; // strictly increasing per (from, to)
  type: 'probe' | 'answer' | 'head' | 'proof' | 'disclosure' | 'control';
  body: string; // base64 of sealed payload
  sig: string; // Ed25519 over canonical JSON of all other fields
}
