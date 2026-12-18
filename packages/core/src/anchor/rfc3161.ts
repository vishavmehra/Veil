// RFC 3161 time stamps, the part that needs no network (roadmap §2.2 item 10): the request a site sends and a reading of the
// receipt that comes back. A time-stamp authority is given a SHA-256 digest and answers with a signed token that says the digest
// existed by the authority's time. Pure (P-8): bytes in, bytes out; the call itself is `src/store/platform.ts`.
//
// What is read here is the shape: the status, the digest the token names, the time and the serial number. What is NOT done here
// is the authority's own signature (CMS over the token, with a certificate chain): that check needs a certificate store this
// code does not hold, so the open verifier shows the receipt as read and tells the reader how to check the signature with
// `openssl ts -verify`. A receipt that passes here is consistent with the digest and the time; it is not yet signed-for.
//
// DER only, because every authority writes DER: tags below 31, lengths up to three bytes, no indefinite lengths.
import { ANCHOR_RECEIPT_MAX_BYTES } from '../config';

const SHA256_OID = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01];
const SIGNED_DATA_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];
const TST_INFO_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x01, 0x04];

const DIGEST = /^[0-9a-f]{64}$/;
const HEX = /^(?:[0-9a-f]{2})*$/;

/** Bytes of lowercase hex, or undefined for anything else or for more than `maxBytes`. */
export function hexToBytes(hex: string, maxBytes: number = ANCHOR_RECEIPT_MAX_BYTES): Uint8Array | undefined {
  if (hex.length > maxBytes * 2 || !HEX.test(hex)) return undefined;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const bytesToHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/**
 * The 59 bytes of a TimeStampReq for one SHA-256 digest: version 1, the message imprint, and `certReq` true so the token carries
 * the authority's certificate (a reader then needs only the authority's root to check it). No nonce: the reply is judged by the
 * digest it names, and a replayed reply for the same digest can only say an earlier, true time.
 */
export function buildTimestampRequest(digestHex: string): Uint8Array {
  if (!DIGEST.test(digestHex)) throw new RangeError('timestamp: the digest is not 64 hex characters');
  const head = [0x30, 0x39, 0x02, 0x01, 0x01, 0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, ...SHA256_OID, 0x05, 0x00, 0x04, 0x20];
  const out = new Uint8Array(head.length + 32 + 3);
  out.set(head);
  out.set(hexToBytes(digestHex) as Uint8Array, head.length);
  out.set([0x01, 0x01, 0xff], head.length + 32); // certReq TRUE
  return out;
}

/** One DER element: its tag and the range of its content. */
interface Der {
  tag: number;
  start: number;
  end: number;
}

function readDer(b: Uint8Array, at: number, limit: number): Der | undefined {
  if (at + 2 > limit) return undefined;
  const tag = b[at] ?? 0;
  if ((tag & 0x1f) === 0x1f) return undefined; // the long tag form: not used by a time stamp
  let len = b[at + 1] ?? 0;
  let p = at + 2;
  if (len >= 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 3 || p + n > limit) return undefined; // indefinite or absurd lengths are not DER
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + (b[p + i] ?? 0);
    p += n;
  }
  return p + len > limit ? undefined : { tag, start: p, end: p + len };
}

/** The elements directly inside `parent`, or undefined if they do not exactly fill it. */
function children(b: Uint8Array, parent: Der): Der[] | undefined {
  const out: Der[] = [];
  for (let at = parent.start; at < parent.end; ) {
    const d = readDer(b, at, parent.end);
    if (d === undefined) return undefined;
    out.push(d);
    at = d.end;
  }
  return out;
}

const sameBytes = (b: Uint8Array, d: Der, want: readonly number[]): boolean =>
  d.end - d.start === want.length && want.every((x, i) => b[d.start + i] === x);

/** The elements of a SEQUENCE (0x30) or one of the context tags `want`, or undefined. */
const inside = (b: Uint8Array, d: Der | undefined, want: number): Der[] | undefined =>
  d === undefined || d.tag !== want ? undefined : children(b, d);

const GENERALIZED_TIME = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d{1,6}))?Z$/;
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** `YYYYMMDDHHMMSS[.f]Z` as the one time spelling the anchor record uses (`...T..:..:...mmmZ`), or undefined for an impossible time. */
export function generalizedTimeToIso(text: string): string | undefined {
  const m = GENERALIZED_TIME.exec(text);
  if (m === null) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (y < 1970 || mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return undefined;
  if (d < 1 || d > (DAYS[mo - 1] as number) + (mo === 2 && isLeap(y) ? 1 : 0)) return undefined;
  const ms = (m[7] ?? '').padEnd(3, '0').slice(0, 3);
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${String(y).padStart(4, '0')}-${p2(mo)}-${p2(d)}T${p2(h)}:${p2(mi)}:${p2(s)}.${ms}Z`;
}

/** What a granted time stamp says. */
export interface TimestampToken {
  /** The authority's time, `YYYY-MM-DDTHH:MM:SS.mmmZ`. */
  genTime: string;
  /** The digest the token names, hex, and whether it is a SHA-256 one. */
  imprint: string;
  sha256: boolean;
  /** The token's serial number: hex of the INTEGER without leading zero bytes. With the authority, it names the token. */
  serial: string;
}

export interface TimestampReply {
  /** PKIStatus: 0 granted, 1 granted with modifications; anything else is a refusal and has no token. */
  status: number;
  token?: TimestampToken;
}

/** The status, and for a granted reply the token. Undefined for bytes that are not a TimeStampResp. Never throws. */
export function readTimestampReply(b: Uint8Array): TimestampReply | undefined {
  const top = readDer(b, 0, b.length);
  if (top === undefined || top.tag !== 0x30 || top.end !== b.length) return undefined;
  const [statusInfo, contentInfo, ...extra] = children(b, top) ?? [];
  if (statusInfo === undefined || statusInfo.tag !== 0x30 || extra.length > 0) return undefined;
  const code = inside(b, statusInfo, 0x30)?.[0];
  if (code === undefined || code.tag !== 0x02 || code.end - code.start !== 1) return undefined;
  const status = b[code.start] ?? 255;
  if (status > 1) return contentInfo === undefined ? { status } : undefined; // a refusal carries no token
  if (contentInfo === undefined) return undefined;

  // ContentInfo { signedData OID, [0] SignedData { version, digestAlgorithms, EncapsulatedContentInfo { TSTInfo OID, [0] OCTET STRING }, ... } }
  const [oid, explicit] = inside(b, contentInfo, 0x30) ?? [];
  if (oid === undefined || oid.tag !== 0x06 || !sameBytes(b, oid, SIGNED_DATA_OID)) return undefined;
  const signed = inside(b, explicit, 0xa0)?.[0];
  const encap = inside(b, signed, 0x30)?.[2];
  const [typeOid, wrapped] = inside(b, encap, 0x30) ?? [];
  if (typeOid === undefined || typeOid.tag !== 0x06 || !sameBytes(b, typeOid, TST_INFO_OID)) return undefined;
  const octets = inside(b, wrapped, 0xa0)?.[0];
  if (octets === undefined || octets.tag !== 0x04) return undefined;

  // TSTInfo { version, policy, messageImprint { algorithm { OID, ... }, OCTET STRING }, serialNumber, genTime, ... }
  const tst = readDer(b, octets.start, octets.end);
  const info = tst !== undefined && tst.tag === 0x30 && tst.end === octets.end ? children(b, tst) : undefined;
  const imprint = inside(b, info?.[2], 0x30);
  const serial = info?.[3];
  const time = info?.[4];
  if (imprint === undefined || serial === undefined || time === undefined) return undefined;
  const algorithm = inside(b, imprint[0], 0x30)?.[0];
  const digest = imprint[1];
  if (algorithm === undefined || algorithm.tag !== 0x06 || digest === undefined || digest.tag !== 0x04) return undefined;
  if (serial.tag !== 0x02 || serial.end === serial.start || time.tag !== 0x18 || time.end - time.start > 32) return undefined;
  const genTime = generalizedTimeToIso(String.fromCharCode(...b.subarray(time.start, time.end)));
  if (genTime === undefined) return undefined;
  const serialHex = bytesToHex(b.subarray(serial.start, serial.end)).replace(/^(?:00)+(?=.)/, '');
  return {
    status,
    token: { genTime, imprint: bytesToHex(b.subarray(digest.start, digest.end)), sha256: sameBytes(b, algorithm, SHA256_OID), serial: serialHex },
  };
}
