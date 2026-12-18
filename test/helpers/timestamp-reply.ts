// Test-only: a DER writer for RFC 3161 TimeStampResp, so tests can play the time-stamp service with no network. It builds the same
// nesting a real service sends (status, then ContentInfo > SignedData > TSTInfo, with a stand-in for certificates and signature),
// and `test/core/anchor.rfc3161.test.ts` checks that the reader also reads a real reply captured from the service (freetsa-reply.ts).
import { hexToBytes } from '../../packages/core/src/anchor/rfc3161';

const SHA256 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01];
const SHA1 = [0x2b, 0x0e, 0x03, 0x02, 0x1a];
const SIGNED_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];
const TST_INFO = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x01, 0x04];
const POLICY = [0x2b, 0x06, 0x01, 0x04, 0x01, 0x82, 0x37, 0x01, 0x01];

function len(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return [0x80 | bytes.length, ...bytes];
}

/** One DER element. */
export const der = (tag: number, ...parts: (number[] | Uint8Array)[]): number[] => {
  const body = parts.flatMap((p) => Array.from(p));
  return [tag, ...len(body.length), ...body];
};

const int = (...bytes: number[]): number[] => der(0x02, bytes);
const oid = (bytes: number[]): number[] => der(0x06, bytes);

export interface ReplyOptions {
  /** The digest the service was given, hex. */
  digestHex: string;
  /** `YYYYMMDDHHMMSS[.f]Z`. */
  genTime?: string;
  /** The serial number's content bytes. */
  serial?: number[];
  /** 0 granted, 1 granted with modifications, 2 rejection. A status above 1 carries no token. */
  status?: number;
  /** Use SHA-1's identifier for the imprint instead of SHA-256's. */
  sha1?: boolean;
  /** Extra bytes appended after the last element of the reply (a reply that is not exactly one element). */
  trailing?: number[];
}

/** The bytes of a reply, as a service would send them. */
export function timestampReply(o: ReplyOptions): Uint8Array {
  const status = o.status ?? 0;
  const statusInfo = der(0x30, int(status));
  if (status > 1) return Uint8Array.from([...der(0x30, statusInfo), ...(o.trailing ?? [])]);
  const imprint = der(0x30, der(0x30, oid(o.sha1 === true ? SHA1 : SHA256), [0x05, 0x00]), der(0x04, hexToBytes(o.digestHex, 64) as Uint8Array));
  const time = Array.from(new TextEncoder().encode(o.genTime ?? '20261218093015Z'));
  const tstInfo = der(0x30, int(1), oid(POLICY), imprint, int(...(o.serial ?? [0x1a, 0x2b, 0x3c])), der(0x18, time));
  const encap = der(0x30, oid(TST_INFO), der(0xa0, der(0x04, tstInfo)));
  const signedData = der(0x30, int(3), der(0x31, der(0x30, oid(SHA256))), encap, der(0xa0, der(0x30)), der(0x31, der(0x30, int(1))));
  const contentInfo = der(0x30, oid(SIGNED_DATA), der(0xa0, signedData));
  return Uint8Array.from([...der(0x30, statusInfo, contentInfo), ...(o.trailing ?? [])]);
}
