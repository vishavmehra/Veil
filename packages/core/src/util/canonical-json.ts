// Canonical JSON for signing and hashing (constraints §4: keys sorted, no whitespace, UTF-8).
// Signatures and hash chains depend on exact bytes, so this file is deliberately small and strict.

export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
  }
}

/** True for `{}` literals, `JSON.parse` output and null-prototype objects. False for arrays, class instances, Date, Map... */
function isPlainObject(v: object): boolean {
  if (Object.prototype.toString.call(v) !== '[object Object]') return false;
  const proto: unknown = Object.getPrototypeOf(v);
  // proto === null, or proto is a root prototype (its own prototype is null): `Object.prototype`, even cross-realm.
  return proto === null || (typeof proto === 'object' && Object.getPrototypeOf(proto) === null);
}

/**
 * Serialises `value` to canonical JSON: object keys sorted by UTF-16 code unit order, no whitespace.
 *
 * Throws `CanonicalJsonError` for anything that has no single canonical form: non-integer or unsafe numbers,
 * `undefined` or holes in arrays, bigint, symbols, functions, and non-plain objects. Object properties whose
 * value is `undefined` are omitted, so an absent optional field and an explicit `undefined` sign identically.
 */
export function canonicalJson(value: unknown): string {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isSafeInteger(value)) throw new CanonicalJsonError('number is not a safe integer');
      return JSON.stringify(value); // -0 becomes "0"
    case 'object':
      break;
    default:
      throw new CanonicalJsonError(`cannot serialise a value of type ${typeof value}`);
  }
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new CanonicalJsonError('array has a hole');
      parts.push(canonicalJson(value[i]));
    }
    return `[${parts.join(',')}]`;
  }
  if (!isPlainObject(value)) throw new CanonicalJsonError('only plain objects are allowed');
  const record = value as Record<string, unknown>;
  // Default sort compares strings by UTF-16 code unit, which is the order the rule requires.
  const keys = Object.keys(record).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const v = record[key];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
  }
  return `{${parts.join(',')}}`;
}
