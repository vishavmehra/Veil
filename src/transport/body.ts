// Envelope bodies: encode, seal, open and strictly validate (technical-doc §4.2, D-36). Everything decoded here comes
// from another company, so nothing is trusted until its shape is checked field by field (§4.3 rule 5: typed bodies only).
import {
  CONTROL_OPS,
  MAX_PROBE_CHARS,
  asHead,
  asInclusion,
  asLeaf,
  canonicalJson,
  isUlid,
  type Answer,
  type Body,
  type ConsistencyProof,
  type ControlOp,
  type Envelope,
  type PairingOp,
  type Probe,
} from '@veil/core';
import { fromBase64, hmacSha256Hex, open, seal, toBase64, unhex, utf8 } from '@veil/crypto';
import type { Deps } from '../deps';
import { isOrg, isScope } from '../state/keys';
import type { SiteIdentity } from '../state/identity';

const HEX_RE = /^[0-9a-f]*$/;
const DEC_RE = /^(0|[1-9][0-9]*)$/;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 512): v is string => typeof v === 'string' && v.length <= max;
const isHex = (v: unknown, len: number): v is string =>
  typeof v === 'string' && v.length === len && HEX_RE.test(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export const isPairingOp = (op: ControlOp): op is PairingOp => op === 'pair' || op === 'pair-ack';

/** D-36: the HMAC-SHA256 of the canonical body (without `mac`) under the one-time pairing code. */
export function pairingMac(code: string, body: { type: 'control'; op: PairingOp; data: unknown }): string {
  return hmacSha256Hex(code, canonicalJson({ type: body.type, op: body.op, data: body.data }));
}

/** Wire form of a body: sealed to the partner, except pairing messages, which are signed but not sealed (D-36). */
export function encodeBody(deps: Deps, body: Body, sealKeyHex: string): string {
  const json = utf8(JSON.stringify(body));
  if (body.type === 'control' && isPairingOp(body.op)) return toBase64(json);
  return toBase64(seal(json, unhex(sealKeyHex), deps.rand));
}

/** The plaintext JSON of an unsealed pairing body, or undefined if the bytes are not JSON. Never throws. */
export function readPlainBody(env: Pick<Envelope, 'body'>): unknown {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(env.body));
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Opens a sealed body with this site's key and parses it. Undefined on any failure. Never throws. */
export function readSealedBody(env: Pick<Envelope, 'body'>, me: SiteIdentity): unknown {
  try {
    const plain = open(fromBase64(env.body), me.seal.secretKey);
    return plain === null ? undefined : JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    return undefined;
  }
}

function asProbe(v: unknown): Probe | undefined {
  if (!isObj(v)) return undefined;
  const { id, text, schemaId, sender, sig } = v;
  if (typeof id !== 'string' || !isUlid(id) || !isStr(text, MAX_PROBE_CHARS) || text === '') return undefined;
  if (!isStr(schemaId, 64) || !isOrg(sender) || !isHex(sig, 128)) return undefined;
  return { id, text, schemaId, sender, sig };
}

function asAnswer(v: unknown): Answer | undefined {
  if (!isObj(v)) return undefined;
  const { probeId, value, costBits, tick } = v;
  if (typeof probeId !== 'string' || !isUlid(probeId) || !isCount(costBits) || !isCount(tick))
    return undefined;
  const scalar = (x: unknown): boolean => typeof x === 'boolean' || isCount(x);
  const okValue = scalar(value) || (Array.isArray(value) && value.length <= 8 && value.every(isCount));
  return okValue ? { probeId, value: value as Answer['value'], costBits, tick } : undefined;
}

/** Core's check of a head from outside, re-exported: pairing and heads in envelopes validate with the same code (D-65). */
export { asHead, asInclusion, asLeaf };

export function asConsistency(v: unknown): ConsistencyProof | undefined {
  if (!isObj(v) || !isCount(v['from']) || !isCount(v['to']) || !Array.isArray(v['path'])) return undefined;
  const path = v['path'];
  if (path.length > 64 || !path.every((p) => typeof p === 'string' && DEC_RE.test(p) && p.length <= 80))
    return undefined;
  return { from: v['from'], to: v['to'], path: path as string[] };
}

/** Moved here from `resolvers/proof` so the completion notice can use it too without the two importing each other. */
/** Validates a decoded body against the envelope's declared type. Undefined means: refuse, run no handler. */
export function parseBody(type: Envelope['type'], raw: unknown): Body | undefined {
  if (!isObj(raw) || raw['type'] !== type) return undefined;
  switch (type) {
    case 'probe': {
      const probe = asProbe(raw['probe']);
      return isScope(raw['scope']) && probe ? { type, scope: raw['scope'], probe } : undefined;
    }
    case 'answer': {
      const answer = asAnswer(raw['answer']);
      const ok = isScope(raw['scope']) && isHex(raw['transcriptHash'], 64);
      return ok && answer
        ? { type, scope: raw['scope'] as string, answer, transcriptHash: raw['transcriptHash'] as string }
        : undefined;
    }
    case 'head': {
      const head = asHead(raw['head']);
      if (!head) return undefined;
      if (raw['consistency'] === undefined) return { type, head };
      const consistency = asConsistency(raw['consistency']);
      return consistency ? { type, head, consistency } : undefined;
    }
    case 'proof':
      // The proof object is validated in full by `resolvers/proof` in D-34 order; here only that it is an object.
      return isScope(raw['scope']) && isObj(raw['proof'])
        ? { type, scope: raw['scope'], proof: raw['proof'] as never }
        : undefined;
    case 'disclosure': {
      // P1 single-event disclosure (D-65): one leaf and its inclusion proof, no head. The receiver checks it against the head
      // it pinned, never against one the sender names.
      const leaf = asLeaf(raw['leaf']);
      const inclusion = asInclusion(raw['inclusion']);
      return leaf && inclusion ? { type, leaf, inclusion } : undefined;
    }
    case 'control': {
      const op = raw['op'];
      if (typeof op !== 'string' || !(CONTROL_OPS as string[]).includes(op) || !isObj(raw['data']))
        return undefined;
      if (isPairingOp(op as ControlOp)) {
        return isHex(raw['mac'], 64)
          ? { type, op: op as PairingOp, data: raw['data'], mac: raw['mac'] }
          : undefined;
      }
      return { type, op: op as Exclude<ControlOp, PairingOp>, data: raw['data'] };
    }
  }
}
