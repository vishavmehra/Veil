import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptEnvelope, nextOutbound } from '../../packages/core/src/envelope/accept';
import type { AcceptContext } from '../../packages/core/src/envelope/accept';
import { ENVELOPE_TYPES } from '../../packages/core/src/envelope/body';
import { encodeEnvelope } from '../../packages/core/src/envelope/codec';
import type { Envelope, Partner } from '../../packages/core/src/types/partner';
import { ulid } from '../../packages/core/src/util/ulid';

// P-11 / D-39: raw size, decode, sender known and allowed, signature, sequence, idempotency, then the handler.

const MAX = 65_536;
const PEER = 'a'.repeat(32);
const SELF = 'b'.repeat(32);
const OTHER = 'c'.repeat(32);
const SIG = 'ab'.repeat(64);
const idOf = (n: number): string => ulid(1_700_000_000_000 + n, new Uint8Array(10).fill(n));

const envelope = (over: Partial<Envelope> = {}): Envelope => ({
  v: 1,
  id: idOf(1),
  from: PEER,
  to: SELF,
  seq: 1,
  type: 'probe',
  body: 'eyJhIjoxfQ==',
  sig: SIG,
  ...over,
});

const partner = (over: Partial<Partner> = {}): Partner => ({
  id: PEER,
  name: 'Peer',
  inboundUrl: 'https://peer.example/inbound',
  signKey: '11'.repeat(32),
  sealKey: '22'.repeat(32),
  lastSeqIn: 0,
  lastSeqOut: 0,
  state: 'active',
  ...over,
});

interface Rig {
  ctx: AcceptContext;
  partnerOf: ReturnType<typeof vi.fn>;
  verifySig: ReturnType<typeof vi.fn>;
  seen: ReturnType<typeof vi.fn>;
  pairingMacOk: ReturnType<typeof vi.fn>;
}

function rig(
  p: Partner | null = partner(),
  opts: { sigOk?: boolean; seenIds?: string[]; macOk?: boolean; noMacFn?: boolean } = {},
): Rig {
  const partnerOf = vi.fn((id: string) => (id === PEER ? (p ?? undefined) : undefined));
  const verifySig = vi.fn(() => opts.sigOk ?? true);
  const seenIds = new Set(opts.seenIds ?? []);
  const seen = vi.fn((id: string) => seenIds.has(id));
  const pairingMacOk = vi.fn(() => opts.macOk ?? true);
  const ctx: AcceptContext = {
    maxBytes: MAX,
    self: SELF,
    partnerOf,
    verifySig,
    seen,
    ...(opts.noMacFn ? {} : { pairingMacOk }),
  };
  return { ctx, partnerOf, verifySig, seen, pairingMacOk };
}

const run = (env: Envelope, ctx: AcceptContext) => {
  const raw = encodeEnvelope(env);
  return acceptEnvelope(new TextEncoder().encode(raw).length, raw, ctx);
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('acceptEnvelope: the accepting path', () => {
  it('accepts a valid envelope from an active partner and returns it', () => {
    const r = rig();
    const e = envelope();
    expect(run(e, r.ctx)).toEqual({ ok: true, env: e });
  });

  it('checks sender, signature and idempotency in that order, once each', () => {
    const r = rig();
    run(envelope(), r.ctx);
    expect(r.partnerOf).toHaveBeenCalledTimes(1);
    expect(r.partnerOf).toHaveBeenCalledWith(PEER);
    expect(r.verifySig).toHaveBeenCalledTimes(1);
    expect(r.seen).toHaveBeenCalledTimes(1);
    expect(r.seen).toHaveBeenCalledWith(envelope().id);
    const order = (f: ReturnType<typeof vi.fn>): number => f.mock.invocationCallOrder[0] ?? Infinity;
    expect(order(r.partnerOf)).toBeLessThan(order(r.verifySig));
    expect(order(r.verifySig)).toBeLessThan(order(r.seen));
  });

  it('accepts every envelope type from an active partner', () => {
    for (const type of ENVELOPE_TYPES) {
      expect(run(envelope({ type }), rig().ctx)).toMatchObject({ ok: true });
    }
  });

  it('accepts the next sequence number and a larger one (gaps are allowed; only seq > lastSeqIn is required)', () => {
    expect(run(envelope({ seq: 8 }), rig(partner({ lastSeqIn: 7 })).ctx)).toMatchObject({ ok: true });
    expect(run(envelope({ seq: 12 }), rig(partner({ lastSeqIn: 7 })).ctx)).toMatchObject({ ok: true });
  });

  it('does not change the partner record (pure)', () => {
    const p = partner({ lastSeqIn: 3 });
    const before = JSON.stringify(p);
    run(envelope({ seq: 4 }), rig(p).ctx);
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('acceptEnvelope: size is checked first, before decoding', () => {
  it('rejects an oversize envelope without decoding it or consulting anything', () => {
    const r = rig();
    const parse = vi.spyOn(JSON, 'parse');
    const raw = encodeEnvelope(envelope());
    const res = acceptEnvelope(MAX + 1, raw, r.ctx);
    expect(res).toEqual({ ok: false, reason: 'too-large' });
    expect(parse).not.toHaveBeenCalled();
    expect(r.partnerOf).not.toHaveBeenCalled();
    expect(r.verifySig).not.toHaveBeenCalled();
    expect(r.seen).not.toHaveBeenCalled();
  });

  it('rejects at the boundary: exactly maxBytes passes the size check, one more does not', () => {
    const raw = encodeEnvelope(envelope());
    const len = new TextEncoder().encode(raw).length;
    const r = rig();
    expect(acceptEnvelope(len, raw, { ...r.ctx, maxBytes: len })).toMatchObject({ ok: true });
    expect(acceptEnvelope(len, raw, { ...r.ctx, maxBytes: len - 1 })).toEqual({
      ok: false,
      reason: 'too-large',
    });
  });

  it('fails closed when the caller-supplied length is not a usable number', () => {
    const raw = encodeEnvelope(envelope());
    for (const bad of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
      const parse = vi.spyOn(JSON, 'parse');
      expect(acceptEnvelope(bad, raw, rig().ctx)).toEqual({ ok: false, reason: 'too-large' });
      expect(parse).not.toHaveBeenCalled();
      parse.mockRestore();
    }
  });

  it('does not trust a small declared length when the text itself is over the cap', () => {
    const r = rig();
    const parse = vi.spyOn(JSON, 'parse');
    const raw = 'x'.repeat(MAX + 1);
    expect(acceptEnvelope(10, raw, r.ctx)).toEqual({ ok: false, reason: 'too-large' });
    expect(parse).not.toHaveBeenCalled();
    expect(r.partnerOf).not.toHaveBeenCalled();
  });

  it('does decode when the size is fine (control for the tests above)', () => {
    const parse = vi.spyOn(JSON, 'parse');
    run(envelope(), rig().ctx);
    expect(parse).toHaveBeenCalled();
  });
});

describe('acceptEnvelope: decoding', () => {
  it.each([
    ['not JSON', 'not json'],
    ['an envelope with an extra field', JSON.stringify({ ...envelope(), extra: 1 })],
    ['an envelope with a bad id', JSON.stringify(envelope({ id: 'nope' }))],
    ['an envelope of version 2', JSON.stringify({ ...envelope(), v: 2 })],
  ])('rejects %s as malformed and consults nothing', (_n, raw) => {
    const r = rig();
    expect(acceptEnvelope(new TextEncoder().encode(raw).length, raw, r.ctx)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(r.partnerOf).not.toHaveBeenCalled();
    expect(r.verifySig).not.toHaveBeenCalled();
  });

  it('rejects an envelope addressed to another organisation, so a replay to the wrong site is refused', () => {
    const r = rig();
    expect(run(envelope({ to: OTHER }), r.ctx)).toEqual({ ok: false, reason: 'wrong-recipient' });
    expect(r.partnerOf).not.toHaveBeenCalled();
    expect(r.verifySig).not.toHaveBeenCalled();
  });
});

describe('acceptEnvelope: sender and state', () => {
  it('rejects an unknown sender before verifying any signature', () => {
    const r = rig(null);
    expect(run(envelope(), r.ctx)).toEqual({ ok: false, reason: 'unknown-sender' });
    expect(r.verifySig).not.toHaveBeenCalled();
    expect(r.seen).not.toHaveBeenCalled();
  });

  it('rejects a suspended partner before verifying any signature', () => {
    const r = rig(partner({ state: 'suspended' }));
    expect(run(envelope(), r.ctx)).toEqual({ ok: false, reason: 'sender-not-active' });
    expect(r.verifySig).not.toHaveBeenCalled();
    expect(r.pairingMacOk).not.toHaveBeenCalled();
  });

  it('rejects every non-control type from a pending partner, without even checking the MAC', () => {
    for (const type of ENVELOPE_TYPES.filter((t) => t !== 'control')) {
      const r = rig(partner({ state: 'pending' }));
      expect(run(envelope({ type }), r.ctx)).toEqual({ ok: false, reason: 'sender-not-active' });
      expect(r.pairingMacOk).not.toHaveBeenCalled();
      expect(r.verifySig).not.toHaveBeenCalled();
    }
  });

  it('accepts a control envelope from a pending partner only with a valid pairing MAC', () => {
    const ok = rig(partner({ state: 'pending' }), { macOk: true });
    const e = envelope({ type: 'control' });
    expect(run(e, ok.ctx)).toEqual({ ok: true, env: e });
    expect(ok.pairingMacOk).toHaveBeenCalledWith(e);

    const bad = rig(partner({ state: 'pending' }), { macOk: false });
    expect(run(e, bad.ctx)).toEqual({ ok: false, reason: 'bad-pairing-mac' });
    expect(bad.verifySig).not.toHaveBeenCalled();
  });

  it('rejects a control envelope from a pending partner when no MAC check is supplied', () => {
    const r = rig(partner({ state: 'pending' }), { noMacFn: true });
    expect(run(envelope({ type: 'control' }), r.ctx)).toEqual({ ok: false, reason: 'bad-pairing-mac' });
    expect(r.verifySig).not.toHaveBeenCalled();
  });

  it('still verifies the signature and sequence of a pending partner that passed the MAC check', () => {
    const e = envelope({ type: 'control' });
    expect(run(e, rig(partner({ state: 'pending' }), { macOk: true, sigOk: false }).ctx)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
    expect(run(e, rig(partner({ state: 'pending', lastSeqIn: 1 }), { macOk: true }).ctx)).toEqual({
      ok: false,
      reason: 'stale-seq',
    });
  });

  it('does not call the MAC check for an active partner', () => {
    const r = rig();
    run(envelope({ type: 'control' }), r.ctx);
    expect(r.pairingMacOk).not.toHaveBeenCalled();
  });
});

describe('acceptEnvelope: signature', () => {
  it('rejects a bad signature, and never consults sequence or idempotency state after it', () => {
    const r = rig(partner({ lastSeqIn: 9 }), { sigOk: false, seenIds: [envelope().id] });
    expect(run(envelope({ seq: 1 }), r.ctx)).toEqual({ ok: false, reason: 'bad-signature' });
    expect(r.verifySig).toHaveBeenCalledTimes(1);
    expect(r.seen).not.toHaveBeenCalled();
  });

  it('hands the parsed envelope to the verifier', () => {
    const r = rig();
    const e = envelope({ seq: 5 });
    run(e, r.ctx);
    expect(r.verifySig).toHaveBeenCalledWith(e);
  });
});

describe('acceptEnvelope: sequence and idempotency', () => {
  it('rejects a replayed sequence number (equal to lastSeqIn) with a fresh id', () => {
    expect(run(envelope({ seq: 5 }), rig(partner({ lastSeqIn: 5 })).ctx)).toEqual({
      ok: false,
      reason: 'stale-seq',
    });
  });

  it('rejects an out-of-order sequence number (lower than lastSeqIn)', () => {
    expect(run(envelope({ seq: 3 }), rig(partner({ lastSeqIn: 5 })).ctx)).toEqual({
      ok: false,
      reason: 'stale-seq',
    });
  });

  it('rejects seq 0 when the counter starts at 0 (first envelope is seq 1)', () => {
    expect(run(envelope({ seq: 0 }), rig(partner({ lastSeqIn: 0 })).ctx)).toEqual({
      ok: false,
      reason: 'stale-seq',
    });
  });

  it('reports a retry of an already processed envelope as duplicate, so the caller can answer 2xx', () => {
    // After the first delivery lastSeqIn == seq; the retry has the same id and the same seq.
    const e = envelope({ seq: 5 });
    const r = rig(partner({ lastSeqIn: 5 }), { seenIds: [e.id] });
    expect(run(e, r.ctx)).toEqual({ ok: false, reason: 'duplicate' });
    expect(r.seen).toHaveBeenCalledWith(e.id);
  });

  it('reports a seen id as duplicate even when its seq is still ahead of lastSeqIn', () => {
    // The handler recorded the id but the sequence update did not land.
    const e = envelope({ seq: 6 });
    expect(run(e, rig(partner({ lastSeqIn: 5 }), { seenIds: [e.id] }).ctx)).toEqual({
      ok: false,
      reason: 'duplicate',
    });
  });

  it('answers duplicate only after the signature checked out: a forged repeat is a bad signature', () => {
    const e = envelope({ seq: 5 });
    const r = rig(partner({ lastSeqIn: 5 }), { seenIds: [e.id], sigOk: false });
    expect(run(e, r.ctx)).toEqual({ ok: false, reason: 'bad-signature' });
    expect(r.seen).not.toHaveBeenCalled();
  });

  it('lets an unseen id through when seq is ahead', () => {
    const e = envelope({ seq: 6 });
    expect(run(e, rig(partner({ lastSeqIn: 5 }), { seenIds: [idOf(99)] }).ctx)).toEqual({ ok: true, env: e });
  });
});

describe('acceptEnvelope: when several checks would fail, the earliest in the order wins', () => {
  it('size beats malformed', () => {
    expect(acceptEnvelope(MAX + 1, 'not json', rig().ctx)).toEqual({ ok: false, reason: 'too-large' });
  });
  it('unknown sender beats a bad signature', () => {
    expect(run(envelope(), rig(null, { sigOk: false }).ctx)).toEqual({ ok: false, reason: 'unknown-sender' });
  });
  it('inactive state beats a bad signature', () => {
    expect(run(envelope(), rig(partner({ state: 'suspended' }), { sigOk: false }).ctx)).toEqual({
      ok: false,
      reason: 'sender-not-active',
    });
  });
  it('a bad signature beats a stale sequence', () => {
    expect(run(envelope({ seq: 1 }), rig(partner({ lastSeqIn: 9 }), { sigOk: false }).ctx)).toEqual({
      ok: false,
      reason: 'bad-signature',
    });
  });
});

describe('nextOutbound (D-33: stop-and-wait, one envelope in flight per partner)', () => {
  it('returns lastSeqOut + 1, so the first envelope is seq 1', () => {
    expect(nextOutbound(partner({ lastSeqOut: 0 }))).toBe(1);
    expect(nextOutbound(partner({ lastSeqOut: 41 }))).toBe(42);
  });

  it('feeds the receiver check: a sequence it issues is accepted, the same one again is not', () => {
    const sender = partner({ lastSeqOut: 4 });
    const seq = nextOutbound(sender);
    expect(run(envelope({ seq }), rig(partner({ lastSeqIn: 4 })).ctx)).toMatchObject({ ok: true });
    expect(run(envelope({ seq }), rig(partner({ lastSeqIn: seq })).ctx)).toMatchObject({ ok: false });
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER])('refuses a lastSeqOut of %s', (n) => {
    expect(() => nextOutbound(partner({ lastSeqOut: n }))).toThrow(RangeError);
  });
});
