import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  encodeEnvelope,
  encodeEnvelopeForSigning,
  isOrgId,
  isReject,
  parseEnvelope,
} from '../../packages/core/src/envelope/codec';
import { CONTROL_OPS, ENVELOPE_TYPES, isEnvelopeType } from '../../packages/core/src/envelope/body';
import type { Body } from '../../packages/core/src/envelope/body';
import type { Envelope } from '../../packages/core/src/types/partner';
import { ulid } from '../../packages/core/src/util/ulid';

const MAX = 65_536;
const ID = ulid(1_700_000_000_000, new Uint8Array(10).fill(7));
const A = 'a'.repeat(32);
const B = '0123456789abcdef'.repeat(2);
const SIG = 'ab'.repeat(64);

const env = (over: Partial<Envelope> = {}): Envelope => ({
  v: 1,
  id: ID,
  from: A,
  to: B,
  seq: 1,
  type: 'probe',
  body: 'eyJhIjoxfQ==',
  sig: SIG,
  ...over,
});

/** Wire text of a valid envelope with one field replaced (value is written as raw JSON, so types can be wrong). */
const withField = (field: string, value: unknown): string => JSON.stringify({ ...env(), [field]: value });
const without = (field: string): string => {
  const o: Record<string, unknown> = { ...env() };
  delete o[field];
  return JSON.stringify(o);
};

describe('encodeEnvelopeForSigning', () => {
  it('is canonical JSON of every field except sig', () => {
    expect(encodeEnvelopeForSigning(env())).toBe(
      `{"body":"eyJhIjoxfQ==","from":"${A}","id":"${ID}","seq":1,"to":"${B}","type":"probe","v":1}`,
    );
  });

  it('does not depend on the input key order', () => {
    const { v, id, from, to, seq, type, body } = env();
    const shuffled = { body, type, seq, to, from, id, v } as Omit<Envelope, 'sig'>;
    expect(encodeEnvelopeForSigning(shuffled)).toBe(encodeEnvelopeForSigning(env()));
  });

  it('never includes sig, even when handed a full envelope', () => {
    expect(encodeEnvelopeForSigning(env())).not.toContain('sig');
    expect(encodeEnvelopeForSigning(env({ sig: 'cd'.repeat(64) }))).toBe(encodeEnvelopeForSigning(env()));
  });

  it('changes when any signed field changes', () => {
    const base = encodeEnvelopeForSigning(env());
    const variants: Partial<Envelope>[] = [
      { id: ulid(1_700_000_000_001, new Uint8Array(10).fill(7)) },
      { from: B },
      { to: A },
      { seq: 2 },
      { type: 'answer' },
      { body: 'AAAA' },
    ];
    for (const v of variants) expect(encodeEnvelopeForSigning(env(v))).not.toBe(base);
  });
});

describe('parseEnvelope', () => {
  it('round-trips through encodeEnvelope', () => {
    const e = env();
    expect(parseEnvelope(encodeEnvelope(e), MAX)).toEqual(e);
  });

  it('accepts every envelope type', () => {
    for (const type of ENVELOPE_TYPES) {
      expect(parseEnvelope(encodeEnvelope(env({ type })), MAX)).toEqual(env({ type }));
    }
  });

  it('accepts seq 0 and the largest safe integer, and base64 with 0, 1 or 2 padding characters', () => {
    expect(parseEnvelope(withField('seq', 0), MAX)).toEqual(env({ seq: 0 }));
    expect(parseEnvelope(withField('seq', Number.MAX_SAFE_INTEGER), MAX)).toEqual(
      env({ seq: Number.MAX_SAFE_INTEGER }),
    );
    for (const body of ['AAAA', 'AAA=', 'AA==', 'a+/z']) {
      expect(parseEnvelope(withField('body', body), MAX)).toEqual(env({ body }));
    }
  });

  it('round-trips for arbitrary valid field values (property)', async () => {
    const hex = (n: number): fc.Arbitrary<string> =>
      fc
        .array(fc.constantFrom(...'0123456789abcdef'.split('')), { minLength: n, maxLength: n })
        .map((a) => a.join(''));
    const arb = fc.record({
      v: fc.constant(1 as const),
      id: fc
        .tuple(fc.integer({ min: 0, max: 2 ** 48 - 1 }), fc.uint8Array({ minLength: 10, maxLength: 10 }))
        .map(([t, r]) => ulid(t, r)),
      from: hex(32),
      to: hex(32),
      seq: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
      type: fc.constantFrom(...ENVELOPE_TYPES),
      body: fc.uint8Array({ minLength: 1, maxLength: 64 }).map((b) => btoa(String.fromCharCode(...b))),
      sig: hex(128),
    });
    await fc.assert(
      fc.property(arb, (e) => {
        expect(parseEnvelope(encodeEnvelope(e), MAX)).toEqual(e);
      }),
    );
  });

  const malformed: [string, string, string][] = [
    ['v is 2', 'v', withField('v', 2)],
    ['v is the string "1"', 'v', withField('v', '1')],
    ['v is null', 'v', withField('v', null)],
    ['id is lowercase', 'id', withField('id', ID.toLowerCase())],
    ['id is too short', 'id', withField('id', ID.slice(1))],
    ['id has an excluded letter', 'id', withField('id', 'U' + ID.slice(1))],
    ['id is a number', 'id', withField('id', 12)],
    ['from is uppercase hex', 'from', withField('from', 'A'.repeat(32))],
    ['from is 31 characters', 'from', withField('from', 'a'.repeat(31))],
    ['from is 33 characters', 'from', withField('from', 'a'.repeat(33))],
    ['from is not hex', 'from', withField('from', 'g'.repeat(32))],
    ['to is bad', 'to', withField('to', 'xyz')],
    ['seq is negative', 'seq', withField('seq', -1)],
    ['seq is fractional', 'seq', withField('seq', 1.5)],
    ['seq is a string', 'seq', withField('seq', '1')],
    ['seq is null', 'seq', withField('seq', null)],
    [
      'seq is unsafe',
      'seq',
      '{"v":1,"id":"' +
        ID +
        '","from":"' +
        A +
        '","to":"' +
        B +
        '","seq":9007199254740993,"type":"probe","body":"AAAA","sig":"' +
        SIG +
        '"}',
    ],
    ['type is unknown', 'type', withField('type', 'status')],
    ['type is wrongly cased', 'type', withField('type', 'Probe')],
    ['type is not a string', 'type', withField('type', 1)],
    ['body is empty', 'body', withField('body', '')],
    ['body is not base64', 'body', withField('body', 'not base64!')],
    ['body has bad padding', 'body', withField('body', 'abc')],
    ['body has padding in the middle', 'body', withField('body', 'AA==AAAA')],
    ['body is url-safe base64', 'body', withField('body', 'ab-_')],
    ['body is not a string', 'body', withField('body', 5)],
    ['sig is empty', 'sig', withField('sig', '')],
    ['sig is not hex', 'sig', withField('sig', 'zz'.repeat(64))],
    ['sig is uppercase hex', 'sig', withField('sig', 'AB'.repeat(64))],
    ['sig is too short', 'sig', withField('sig', 'ab'.repeat(63))],
    ['sig is too long', 'sig', withField('sig', 'ab'.repeat(65))],
    ['sig is not a string', 'sig', withField('sig', 0)],
    ['an extra field is present', 'unknown-field', withField('extra', 1)],
    ['a __proto__ key is present', 'unknown-field', '{"__proto__":{"v":1},' + encodeEnvelope(env()).slice(1)],
    ...(['v', 'id', 'from', 'to', 'seq', 'type', 'body', 'sig'] as const).map(
      (f): [string, string, string] => [`${f} is missing`, f, without(f)],
    ),
  ];

  it.each(malformed)('rejects an envelope where %s', (_name, detail, raw) => {
    const r = parseEnvelope(raw, MAX);
    expect(isReject(r)).toBe(true);
    expect(r).toMatchObject({ ok: false, reason: 'malformed', detail });
  });

  it.each([
    ['not JSON', 'not json'],
    ['empty', ''],
    ['truncated', encodeEnvelope(env()).slice(0, 40)],
    ['a JSON array', '[]'],
    ['a JSON string', '"x"'],
    ['a JSON number', '7'],
    ['JSON null', 'null'],
    ['an empty object', '{}'],
  ])('rejects text that is %s', (_name, raw) => {
    expect(parseEnvelope(raw, MAX)).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('rejects raw text over the byte cap as too-large', () => {
    const raw = encodeEnvelope(env());
    const bytes = new TextEncoder().encode(raw).length;
    expect(parseEnvelope(raw, bytes)).toEqual(env());
    expect(parseEnvelope(raw, bytes - 1)).toMatchObject({ ok: false, reason: 'too-large' });
  });

  it('counts bytes, not characters, against the cap', () => {
    // 100 euro signs are 100 characters but 300 UTF-8 bytes.
    const raw = '€'.repeat(100);
    expect(parseEnvelope(raw, 200)).toMatchObject({ ok: false, reason: 'too-large' });
    expect(parseEnvelope(raw, 300)).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('does not parse text that is over the cap', () => {
    // Would be valid JSON for an envelope, but the size check must win.
    const raw = encodeEnvelope(env());
    expect(parseEnvelope(raw, 10)).toMatchObject({ ok: false, reason: 'too-large' });
  });

  it('returns a value that is not a Reject for a valid envelope', () => {
    expect(isReject(parseEnvelope(encodeEnvelope(env()), MAX))).toBe(false);
  });
});

describe('isOrgId', () => {
  it('accepts 32 lowercase hex characters only', () => {
    expect(isOrgId(A)).toBe(true);
    expect(isOrgId(B)).toBe(true);
    for (const bad of [
      '',
      'a'.repeat(31),
      'a'.repeat(33),
      'A'.repeat(32),
      'g'.repeat(32),
      ' ' + 'a'.repeat(31),
    ]) {
      expect(isOrgId(bad)).toBe(false);
    }
  });
});

describe('body and type tables', () => {
  it('lists the six envelope types of technical-doc §3.7', () => {
    expect([...ENVELOPE_TYPES].sort()).toEqual(['answer', 'control', 'disclosure', 'head', 'probe', 'proof']);
    expect(isEnvelopeType('probe')).toBe(true);
    expect(isEnvelopeType('Probe')).toBe(false);
    expect(isEnvelopeType('toString')).toBe(false);
  });

  it('lists the seven control ops of D-36 and the least-disclosure request (owner approval 2026-12-18)', () => {
    expect([...CONTROL_OPS].sort()).toEqual([
      'bound-request',
      'cheaper-request',
      'confirm',
      'ladder',
      'pair',
      'pair-ack',
      'policy',
      'rotate',
    ]);
  });

  it('types a pair body with a MAC and a confirm body without one', () => {
    const pair: Body = { type: 'control', op: 'pair', data: { code: 'x' }, mac: 'ab'.repeat(32) };
    const confirm: Body = { type: 'control', op: 'confirm', data: null };
    // @ts-expect-error a pair body must carry its MAC (D-36)
    const noMac: Body = { type: 'control', op: 'pair-ack', data: null };
    expect([pair.type, confirm.type, noMac.type]).toEqual(['control', 'control', 'control']);
  });
});
