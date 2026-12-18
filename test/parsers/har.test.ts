import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import { HAR_SCHEMA, LINES_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow } from '../../packages/core/src/types/labels';
import { FileFormatError, parseHar } from '../../packages/parsers/src';
import sampleText from '../../demo/trace.sample.har?raw';

const sample = parseHar(sampleText, HAR_SCHEMA);

interface E {
  at?: string;
  time?: number;
  method?: string;
  url?: string;
  reqHeaders?: Array<[string, string]>;
  resHeaders?: Array<[string, string]>;
  status?: number;
  body?: string;
  reqBody?: string;
  query?: Array<[string, string]>;
  bodySize?: number;
  size?: number;
}

function entry(e: E = {}): unknown {
  return {
    startedDateTime: e.at ?? '2026-12-01T10:00:00.000Z',
    time: e.time ?? 120.4,
    request: {
      method: e.method ?? 'GET',
      url: e.url ?? 'https://api.demo.example/api/users/me',
      headers: (e.reqHeaders ?? []).map(([name, value]) => ({ name, value })),
      queryString: (e.query ?? []).map(([name, value]) => ({ name, value })),
      bodySize: e.bodySize ?? 0,
      ...(e.reqBody === undefined ? {} : { postData: { mimeType: 'text/plain', text: e.reqBody } }),
    },
    response: {
      status: e.status ?? 200,
      headers: (e.resHeaders ?? []).map(([name, value]) => ({ name, value })),
      content: { size: e.size ?? 10, ...(e.body === undefined ? {} : { text: e.body }) },
      bodySize: 10,
    },
  };
}

const har = (...entries: unknown[]): string => JSON.stringify({ log: { version: '1.2', entries } });
const one = (e: E): RecordRow => parseHar(har(entry(e)), HAR_SCHEMA)[0] as RecordRow;

describe('the demo trace', () => {
  it('parses to about 40 to 80 rows', () => {
    expect(sample.length).toBeGreaterThanOrEqual(40);
    expect(sample.length).toBeLessThanOrEqual(80);
  });

  it('gives every row only keys the schema knows', () => {
    for (const row of sample) for (const key of Object.keys(row)) expect(lookupField(HAR_SCHEMA, key), key).toBeDefined();
  });

  it('puts only dictionary entries or null into dictionary fields, and only ints in range into int fields', () => {
    for (const row of sample) {
      for (const [key, value] of Object.entries(row)) {
        const spec = lookupField(HAR_SCHEMA, key);
        if (spec === undefined) continue;
        if (spec.type.kind === 'dict') {
          expect(value === null || (HAR_SCHEMA.dictionaries[spec.type.dict] ?? []).includes(String(value)), `${key}=${String(value)}`).toBe(true);
        } else if (spec.type.kind === 'int') {
          expect(value === null || (typeof value === 'number' && value >= spec.type.min && value <= spec.type.max), key).toBe(true);
        } else if (spec.type.kind === 'ms') {
          expect(value === null || (typeof value === 'number' && value >= 0 && Number.isInteger(value)), key).toBe(true);
        } else {
          expect(value === null || typeof value === 'string', key).toBe(true);
        }
      }
    }
  });

  it('starts at 0, in time order, over about four minutes', () => {
    const starts = sample.map((r) => r.start_ms);
    expect(starts[0]).toBe(0);
    expect(starts.every((s, i) => typeof s === 'number' && (i === 0 || s >= (starts[i - 1] as number)))).toBe(true);
    expect(starts[starts.length - 1] as number).toBeGreaterThan(200_000);
    expect(starts[starts.length - 1] as number).toBeLessThan(260_000);
  });

  it('classifies requests into the dictionaries', () => {
    const kinds = new Set(sample.map((r) => r.kind));
    for (const k of ['login', 'token_refresh', 'api', 'static']) expect(kinds.has(k), k).toBe(true);
    expect(sample.filter((r) => r.kind === 'token_refresh').length).toBe(7);
    expect(sample.filter((r) => r.endpoint === 'users.orders').length).toBeGreaterThan(0);
    expect(sample.every((r) => r.host === 'app' || r.host === 'api' || r.host === 'cdn')).toBe(true);
  });

  it('keeps no value outside its field: the file contains markers and none of them sit in a Public field', () => {
    const publicValues = sample.flatMap((r) =>
      Object.entries(r)
        .filter(([k]) => lookupField(HAR_SCHEMA, k)?.label === 'public')
        .map(([, v]) => String(v)),
    );
    expect(sampleText).toContain('VEILMARK-');
    expect(publicValues.some((v) => v.includes('VEILMARK') || v.includes('@'))).toBe(false);
  });
});

describe('dictionary fields', () => {
  it('turn a value that is not in the dictionary into null, never into free text', () => {
    const r = one({ method: 'BREW', url: 'https://evil.example/whatever', body: '{"error":{"code":"E_SOMETHING_NEW"}}' });
    expect(r.method).toBeNull();
    expect(r.host).toBeNull();
    expect(r.kind).toBeNull();
    expect(r.endpoint).toBeNull();
    expect(r.error_code).toBeNull();
  });

  it('upper-cases the method, and reads host, kind and endpoint from the URL', () => {
    const r = one({ method: 'post', url: 'https://app.demo.example/auth/refresh' });
    expect(r).toMatchObject({ method: 'POST', host: 'app', kind: 'token_refresh', endpoint: 'auth.refresh' });
  });

  it('maps a path with an id in it to its template, and an unknown /api path to kind api only', () => {
    expect(one({ url: 'https://api.demo.example/api/users/8842/orders?page=2' })).toMatchObject({ kind: 'api', endpoint: 'users.orders' });
    const r = one({ url: 'https://api.demo.example/api/new-thing' });
    expect(r.kind).toBe('api');
    expect(r.endpoint).toBeNull();
  });

  it('extracts an error code from the response body in the shapes a vendor might use', () => {
    const code = (body: string) => one({ status: 401, body }).error_code;
    expect(code('{"error":{"code":"E_AUTH_EXPIRED"}}')).toBe('E_AUTH_EXPIRED');
    expect(code('{"error":"E_RATE_LIMIT"}')).toBe('E_RATE_LIMIT');
    expect(code('{"error_code":"E_UPSTREAM"}')).toBe('E_UPSTREAM');
    expect(code('{"code":"E_VALIDATION"}')).toBe('E_VALIDATION');
    expect(code('not json')).toBeNull();
    expect(code('{"error":{"code":42}}')).toBeNull();
    expect(code('{"error":{"code":"E_AUTH_EXPIRED"')).toBeNull(); // truncated JSON
  });
});

describe('numeric fields', () => {
  it('keep valid values and null the rest, deterministically', () => {
    expect(one({ status: 404 }).status).toBe(404);
    expect(one({ status: 0 }).status).toBe(0);
    expect(one({ status: 9999 }).status).toBeNull();
    expect(one({ status: -1 }).status).toBeNull();
    expect(one({ status: 200.5 }).status).toBeNull();
    expect(one({ time: 120.6 }).duration_ms).toBe(121);
    expect(one({ time: -1 }).duration_ms).toBeNull();
    expect(one({ bodySize: -1 }).req_bytes).toBeNull();
    expect(one({ bodySize: 42 }).req_bytes).toBe(42);
    expect(one({ size: 77 }).res_bytes).toBe(77);
  });

  it('measures start_ms from the earliest entry, whatever the file order', () => {
    const rows = parseHar(har(entry({ at: '2026-12-01T10:00:05.500Z' }), entry({ at: '2026-12-01T10:00:00.000Z' })), HAR_SCHEMA);
    expect(rows.map((r) => r.start_ms)).toEqual([5500, 0]);
  });

  it('gives null to an entry whose time cannot be read', () => {
    const rows = parseHar(har(entry({ at: 'yesterday-ish' }), entry({})), HAR_SCHEMA);
    expect(rows.map((r) => r.start_ms)).toEqual([null, 0]);
  });
});

describe('headers, queries and bodies', () => {
  it('stores request headers under lower-cased names and never as has_header keys', () => {
    const r = one({ reqHeaders: [['Authorization', 'Bearer VEILMARK-aaaaaa'], ['X-Custom-Id', 'c-1']] });
    expect(r['header.authorization']).toBe('Bearer VEILMARK-aaaaaa');
    expect(r['header.x-custom-id']).toBe('c-1');
    expect(Object.keys(r).some((k) => k.startsWith('has_header.'))).toBe(false);
  });

  it('exposes Set-Cookie from the response as header.set-cookie, and no other response header', () => {
    const r = one({ resHeaders: [['Set-Cookie', 'session=VEILMARK-bbbbbb'], ['X-Response-Only', 'nope']] });
    expect(r['header.set-cookie']).toBe('session=VEILMARK-bbbbbb');
    expect(r['header.x-response-only']).toBeUndefined();
  });

  it('joins a header repeated in a request', () => {
    expect(one({ reqHeaders: [['Accept', 'a'], ['accept', 'b']] })['header.accept']).toBe('a, b');
  });

  it('stores query values under lower-cased names, first one winning, falling back to the URL', () => {
    const r = one({ query: [['Email', 'user01@demo.example'], ['email', 'second'], ['page', '2']] });
    expect(r['query.email']).toBe('user01@demo.example');
    expect(r['query.page']).toBe('2');
    const fromUrl = one({ url: 'https://api.demo.example/api/users/me?Code=4821' });
    expect(fromUrl['query.code']).toBe('4821');
  });

  it('keeps bodies as opaque strings and drops everything else in the entry', () => {
    const r = one({ reqBody: 'hello', body: '{"a":1}' });
    expect(r.req_body).toBe('hello');
    expect(r.res_body).toBe('{"a":1}');
    expect(Object.keys(r).every((k) => lookupField(HAR_SCHEMA, k) !== undefined)).toBe(true);
  });

  it('drops a header or query name the schema cannot name (a dotted name has no wildcard)', () => {
    const r = one({ reqHeaders: [['X.Odd', 'v']], query: [['a.b', 'v']] });
    expect(Object.keys(r).some((k) => k.includes('odd') || k.includes('a.b'))).toBe(false);
  });

  it('does not let a header called __proto__ or constructor touch the row prototype', () => {
    const r = one({ reqHeaders: [['__proto__', 'x'], ['constructor', 'y']] });
    expect(Object.getPrototypeOf(r)).toBe(Object.prototype);
    expect(r['header.__proto__']).toBe('x');
    expect(r['header.constructor']).toBe('y');
  });
});

describe('bad input', () => {
  it('throws FileFormatError for text that is not JSON, without quoting it', () => {
    expect(() => parseHar('VEILMARK-secret not json', HAR_SCHEMA)).toThrow(FileFormatError);
    try {
      parseHar('VEILMARK-secret not json', HAR_SCHEMA);
    } catch (e) {
      expect((e as Error).message).not.toContain('VEILMARK');
    }
  });

  it('throws FileFormatError when log.entries is missing', () => {
    expect(() => parseHar('{}', HAR_SCHEMA)).toThrow(FileFormatError);
    expect(() => parseHar('{"log":{}}', HAR_SCHEMA)).toThrow(FileFormatError);
    expect(() => parseHar('[]', HAR_SCHEMA)).toThrow(FileFormatError);
  });

  it('throws FileFormatError for a schema of another source', () => {
    expect(() => parseHar(har(entry()), LINES_SCHEMA)).toThrow(FileFormatError);
  });

  it('skips entries that are not objects and survives entries with missing parts', () => {
    const rows = parseHar(JSON.stringify({ log: { entries: [null, 5, 'x', {}, { request: 3, response: [] }] } }), HAR_SCHEMA);
    expect(rows).toHaveLength(2);
    for (const row of rows) for (const key of Object.keys(row)) expect(lookupField(HAR_SCHEMA, key)).toBeDefined();
  });

  it('returns no rows for an empty entries list', () => {
    expect(parseHar(har(), HAR_SCHEMA)).toEqual([]);
  });
});
