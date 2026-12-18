// Packing a log leaf into field elements (technical-doc §5.7). The result is the input of `HashLeaf`.
import { STRING_FIELD_TRUNC_BITS } from '../config';
import type { Leaf } from '../types/log';
import { parseFieldDecimal } from './hash';

const STRING_FIELD_LIMIT = 1n << BigInt(STRING_FIELD_TRUNC_BITS);

function packInt(name: string, n: number): bigint {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new RangeError(`leaf.${name} must be a non-negative safe integer`);
  return BigInt(n);
}

function packString(name: string, s: string, sha248: (s: string) => bigint): bigint {
  const v = sha248(s);
  if (v < 0n || v >= STRING_FIELD_LIMIT) {
    throw new RangeError(`sha248 result for leaf.${name} is outside [0, 2^${STRING_FIELD_TRUNC_BITS})`);
  }
  return v;
}

/**
 * Pack a leaf into exactly eight field elements, in this FIXED order. The log circuit must use the same
 * order; changing it is a new leaf format, not an edit (CLAUDE.md §4.5).
 *
 *   0  seq       integer, directly
 *   1  type      string, sha248
 *   2  subject   string, sha248
 *   3  actorHash string, sha248
 *   4  sourceAt  integer, directly
 *   5  sourceId  string, sha248
 *   6  digest    already a decimal field element, parsed directly
 *   7  salt      string (hex), sha248
 *
 * `sha248` is SHA-256 truncated to STRING_FIELD_TRUNC_BITS (248) bits, injected so core stays pure.
 * The leaf hash is then `hashLeaf(packLeaf(leaf, sha248))` with leaf = Poseidon(0, fields...).
 * Throws RangeError on a malformed leaf; a leaf that cannot be packed must never reach the log.
 */
export function packLeaf(leaf: Leaf, sha248: (s: string) => bigint): bigint[] {
  const digest = parseFieldDecimal(leaf.digest);
  if (digest === undefined) throw new RangeError('leaf.digest must be a canonical decimal field element');
  return [
    packInt('seq', leaf.seq),
    packString('type', leaf.type, sha248),
    packString('subject', leaf.subject, sha248),
    packString('actorHash', leaf.actorHash, sha248),
    packInt('sourceAt', leaf.sourceAt),
    packString('sourceId', leaf.sourceId, sha248),
    digest,
    packString('salt', leaf.salt, sha248),
  ];
}
