// RFC 3161 time stamps, the part with no network (roadmap §2.2 item 10): the 59 bytes a site sends and the reading of what comes
// back. The reader is tried on a real reply from the public service (captured once, freetsa-reply.ts), on replies the test helper
// writes with the same nesting, and on damaged bytes: it must say "not a reply" and never throw.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ANCHOR_RECEIPT_MAX_BYTES } from '../../packages/core/src/config';
import {
  buildTimestampRequest,
  bytesToHex,
  generalizedTimeToIso,
  hexToBytes,
  readTimestampReply,
} from '../../packages/core/src/anchor/rfc3161';
import { FREETSA_DIGEST, FREETSA_REPLY_HEX, FREETSA_SERIAL, FREETSA_TIME } from '../helpers/freetsa-reply';
import { timestampReply } from '../helpers/timestamp-reply';

const DIGEST = 'ab'.repeat(32);

describe('the request', () => {
  it('is the 59 bytes of a TimeStampReq for one SHA-256 digest, as the service accepted them on 2026-12-18', () => {
    // `openssl ts -query -in` read this same file as: version 1, sha256, this digest, no nonce, certificate required.
    expect(bytesToHex(buildTimestampRequest(FREETSA_DIGEST))).toBe(
      '3039020101303130' + '0d06096086480165030402010500' + '0420' + FREETSA_DIGEST + '0101ff',
    );
    expect(buildTimestampRequest(FREETSA_DIGEST)).toHaveLength(59);
  });

  it('holds nothing but the digest: no nonce, no policy, no name', () => {
    const a = bytesToHex(buildTimestampRequest(DIGEST));
    const b = bytesToHex(buildTimestampRequest('cd'.repeat(32)));
    // Two requests differ in the 32 digest bytes and nowhere else.
    const diff = [...a].filter((c, i) => c !== b[i]).length;
    expect(diff).toBeGreaterThan(0);
    expect(a.replaceAll(DIGEST, '')).toBe(b.replaceAll('cd'.repeat(32), ''));
  });

  it('refuses anything that is not a 64-character lowercase hex digest', () => {
    for (const bad of ['', 'ab', 'AB'.repeat(32), 'zz'.repeat(32), 'ab'.repeat(33)]) expect(() => buildTimestampRequest(bad)).toThrow(RangeError);
  });
});

describe('reading a real reply from the service', () => {
  const reply = readTimestampReply(hexToBytes(FREETSA_REPLY_HEX) as Uint8Array);

  it('finds the status, the digest it names, the time to the millisecond and the serial number', () => {
    expect(reply).toEqual({
      status: 0,
      token: { genTime: FREETSA_TIME, imprint: FREETSA_DIGEST, sha256: true, serial: FREETSA_SERIAL },
    });
  });

  it('is within the size a receipt is allowed to have', () => {
    expect(FREETSA_REPLY_HEX.length / 2).toBeLessThan(ANCHOR_RECEIPT_MAX_BYTES);
  });

  it('is not a reply any more once a single byte of its structure is cut off', () => {
    const bytes = hexToBytes(FREETSA_REPLY_HEX) as Uint8Array;
    expect(readTimestampReply(bytes.subarray(0, bytes.length - 1))).toBeUndefined();
    expect(readTimestampReply(Uint8Array.from([...bytes, 0]))).toBeUndefined();
  });
});

describe('reading a reply the helper writes', () => {
  const read = (over: Parameters<typeof timestampReply>[0]) => readTimestampReply(timestampReply(over));

  it('reads the fields a service writes, the same way as in the real reply', () => {
    expect(read({ digestHex: DIGEST })).toEqual({
      status: 0,
      token: { genTime: '2026-12-18T09:30:15.000Z', imprint: DIGEST, sha256: true, serial: '1a2b3c' },
    });
  });

  it('keeps fractions of a second to the millisecond and pads a shorter one', () => {
    expect(read({ digestHex: DIGEST, genTime: '20261218093015.5Z' })?.token?.genTime).toBe('2026-12-18T09:30:15.500Z');
    expect(read({ digestHex: DIGEST, genTime: '20261218093015.123456Z' })?.token?.genTime).toBe('2026-12-18T09:30:15.123Z');
  });

  it('writes a serial number without its sign byte', () => {
    expect(read({ digestHex: DIGEST, serial: [0x00, 0x80, 0x01] })?.token?.serial).toBe('8001');
    expect(read({ digestHex: DIGEST, serial: [0x00] })?.token?.serial).toBe('00');
  });

  it('says a SHA-1 imprint is not SHA-256, so the caller can refuse it', () => {
    expect(read({ digestHex: 'ab'.repeat(20), sha1: true })?.token).toMatchObject({ sha256: false });
  });

  it('reads a refusal as a status with no token, and a status of 1 (granted with modifications) as a token', () => {
    expect(read({ digestHex: DIGEST, status: 2 })).toEqual({ status: 2 });
    expect(read({ digestHex: DIGEST, status: 1 })?.status).toBe(1);
    expect(read({ digestHex: DIGEST, status: 1 })?.token).toBeDefined();
  });

  it('is not fooled by bytes after the reply', () => {
    expect(read({ digestHex: DIGEST, trailing: [0] })).toBeUndefined();
    expect(read({ digestHex: DIGEST, status: 2, trailing: [0] })).toBeUndefined();
  });

  it('refuses an impossible time', () => {
    for (const t of ['20261318093015Z', '20261232093015Z', '20261218243015Z', '20261218096015Z', '20261218093060Z', '2026121809301Z', '20261218093015', '19691218093015Z'])
      expect(read({ digestHex: DIGEST, genTime: t }), t).toBeUndefined();
  });
});

describe('the time', () => {
  it('knows the length of each month and a leap year', () => {
    expect(generalizedTimeToIso('20280229000000Z')).toBe('2028-02-29T00:00:00.000Z');
    expect(generalizedTimeToIso('20270229000000Z')).toBeUndefined();
    expect(generalizedTimeToIso('21000229000000Z')).toBeUndefined(); // 2100 is not a leap year
    expect(generalizedTimeToIso('20000229000000Z')).toBe('2000-02-29T00:00:00.000Z');
    expect(generalizedTimeToIso('20261130235959.999Z')).toBe('2026-11-30T23:59:59.999Z');
    expect(generalizedTimeToIso('20261131000000Z')).toBeUndefined();
  });
});

describe('hex', () => {
  it('reads lowercase hex of an even length and nothing else, up to a limit', () => {
    expect(hexToBytes('00ff10')).toEqual(Uint8Array.from([0, 255, 16]));
    expect(hexToBytes('')).toEqual(new Uint8Array(0));
    for (const bad of ['0', 'FF', 'zz', '0x00', ' 00']) expect(hexToBytes(bad), bad).toBeUndefined();
    expect(hexToBytes('00'.repeat(5), 4)).toBeUndefined();
    expect(hexToBytes('00'.repeat(4), 4)).toHaveLength(4);
    expect(bytesToHex(Uint8Array.from([0, 255, 16]))).toBe('00ff10');
  });
});

describe('damaged bytes', () => {
  const good = timestampReply({ digestHex: DIGEST });

  it('every prefix of a reply is "not a reply", never a throw', () => {
    for (let n = 0; n < good.length; n++) expect(readTimestampReply(good.subarray(0, n)), `prefix ${n}`).toBeUndefined();
  });

  it('a single byte changed anywhere never throws (a changed digest byte reads as that other digest: the caller compares it with the one it sent)', () => {
    for (let i = 0; i < good.length; i++) {
      for (const v of [0x00, 0xff, (good[i] ?? 0) ^ 0x01]) {
        const bad = Uint8Array.from(good);
        bad[i] = v;
        expect(() => readTimestampReply(bad), `byte ${i} = ${v}`).not.toThrow();
      }
    }
    const digestAt = bytesToHex(good).indexOf(DIGEST) / 2;
    const other = Uint8Array.from(good);
    other[digestAt] = (other[digestAt] ?? 0) ^ 0xff;
    expect(readTimestampReply(other)?.token?.imprint).not.toBe(DIGEST);
  });

  it('arbitrary bytes are never a reply and never throw', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (bytes) => {
        expect(() => readTimestampReply(bytes)).not.toThrow();
        expect(readTimestampReply(bytes)).toBeUndefined();
      }),
      { numRuns: 300 },
    );
  });

  it('a length that claims more than is there is refused, and so are indefinite and over-long lengths', () => {
    expect(readTimestampReply(Uint8Array.from([0x30, 0x82, 0xff, 0xff, 0x00]))).toBeUndefined();
    expect(readTimestampReply(Uint8Array.from([0x30, 0x80, 0x00, 0x00]))).toBeUndefined();
    expect(readTimestampReply(Uint8Array.from([0x30, 0x84, 0x00, 0x00, 0x00, 0x01, 0x00]))).toBeUndefined();
  });
});
