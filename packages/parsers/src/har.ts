// Browser trace (HAR) parser. Runs in the browser only; the file never leaves it (invariant I-1).
// One HAR entry becomes one row whose keys are schema field names. Every value is validated against the schema.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { FileFormatError, coerceRow } from './rows';

/** Maps a URL path to the dictionary entries it stands for. Vendor knowledge, like the dictionaries themselves. */
export interface EndpointRule {
  readonly path: RegExp;
  readonly endpoint?: string;
  readonly kind?: string;
}

// DOC-GAP: no document says how a path becomes an endpoint or a kind (probe-language §2.3 only gives the example
// "/api/users/8842/orders" -> users.orders). These rules are the demo vendor's; pass your own as the third argument.
export const DEMOAPP_RULES: readonly EndpointRule[] = [
  { path: /^\/auth\/login\/?$/, endpoint: 'auth.login', kind: 'login' },
  { path: /^\/auth\/refresh\/?$/, endpoint: 'auth.refresh', kind: 'token_refresh' },
  { path: /^\/auth\/logout\/?$/, endpoint: 'auth.logout', kind: 'logout' },
  { path: /^\/api\/users\/me\/?$/, endpoint: 'users.me', kind: 'api' },
  { path: /^\/api\/users\/[^/]+\/orders\/?$/, endpoint: 'users.orders', kind: 'api' },
  { path: /^\/api\/orders\/?$/, endpoint: 'orders.create', kind: 'api' },
  { path: /^\/assets\//, endpoint: 'assets.static', kind: 'static' },
  { path: /^\/api\//, kind: 'api' },
];

type Json = Readonly<Record<string, unknown>>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function list(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? v : [];
}

function nonNegative(v: unknown): number | undefined {
  return typeof v === 'number' && v >= 0 ? v : undefined;
}

/** Header names lower-cased; repeated headers joined with ", ". */
function headerMap(headers: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of list(headers)) {
    if (!isObject(h) || typeof h.name !== 'string' || typeof h.value !== 'string') continue;
    const name = h.name.toLowerCase();
    const prev = out.get(name);
    out.set(name, prev === undefined ? h.value : `${prev}, ${h.value}`);
  }
  return out;
}

/** The first value per query-parameter name, names lower-cased (D-37). Prefers the HAR's own `queryString`. */
function queryMap(request: Json, url: URL | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const add = (name: unknown, value: unknown): void => {
    if (typeof name === 'string' && typeof value === 'string' && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), value);
  };
  for (const q of list(request.queryString)) if (isObject(q)) add(q.name, q.value);
  if (out.size === 0 && url !== undefined) for (const [name, value] of url.searchParams) add(name, value);
  return out;
}

function parseUrl(raw: unknown): URL | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

/** Pull an error code out of a JSON response body: `{"error":{"code":..}}`, `{"error":".."}`, `{"error_code":..}`, `{"code":..}`. */
function errorCodeOf(body: unknown): string | undefined {
  if (typeof body !== 'string' || !body.trimStart().startsWith('{')) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!isObject(json)) return undefined;
  const error = json.error;
  const candidates = [isObject(error) ? error.code : error, json.error_code, json.code];
  return candidates.find((c): c is string => typeof c === 'string');
}

function classify(url: URL | undefined, rules: readonly EndpointRule[]): EndpointRule | undefined {
  return url === undefined ? undefined : rules.find((r) => r.path.test(url.pathname));
}

function rawRow(entry: Json, startMs: number | undefined, rules: readonly EndpointRule[]): Record<string, unknown> {
  const request = isObject(entry.request) ? entry.request : {};
  const response = isObject(entry.response) ? entry.response : {};
  const content = isObject(response.content) ? response.content : {};
  const postData = isObject(request.postData) ? request.postData : {};
  const url = parseUrl(request.url);
  const rule = classify(url, rules);
  const resBody = typeof content.text === 'string' ? content.text : undefined;

  const raw: Record<string, unknown> = {
    method: typeof request.method === 'string' ? request.method.toUpperCase() : undefined,
    status: response.status,
    kind: rule?.kind,
    endpoint: rule?.endpoint,
    host: url?.hostname.split('.')[0],
    start_ms: startMs,
    duration_ms: nonNegative(entry.time),
    req_bytes: nonNegative(request.bodySize),
    res_bytes: nonNegative(content.size) ?? nonNegative(response.bodySize),
    error_code: errorCodeOf(resBody),
    req_body: typeof postData.text === 'string' ? postData.text : undefined,
    res_body: resBody,
  };
  for (const [name, value] of headerMap(request.headers)) raw[`header.${name}`] = value;
  // Set-Cookie exists only on responses; it is the one response header exposed, as `header.set-cookie`.
  const setCookie = headerMap(response.headers).get('set-cookie');
  if (setCookie !== undefined) raw['header.set-cookie'] = setCookie;
  for (const [name, value] of queryMap(request, url)) raw[`query.${name}`] = value;
  return raw;
}

/**
 * Parse HAR text into rows. `start_ms` counts from the earliest entry, so offsets are never negative. Values that do
 * not fit the schema become null; keys the schema does not know are dropped. Throws `FileFormatError` when the text
 * is not a HAR document.
 */
export function parseHar(text: string, schema: Schema, rules: readonly EndpointRule[] = DEMOAPP_RULES): RecordRow[] {
  if (schema.source !== 'requests') throw new FileFormatError('HAR files need a requests schema');
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new FileFormatError('This is not a HAR file: it is not valid JSON.');
  }
  const log = isObject(doc) ? doc.log : undefined;
  const entries = isObject(log) && Array.isArray(log.entries) ? log.entries.filter(isObject) : undefined;
  if (entries === undefined) throw new FileFormatError('This is not a HAR file: log.entries is missing.');

  const times = entries.map((e) => (typeof e.startedDateTime === 'string' ? Date.parse(e.startedDateTime) : Number.NaN));
  const finite = times.filter(Number.isFinite);
  const base = finite.length > 0 ? finite.reduce((a, b) => Math.min(a, b)) : undefined; // no spread: files can be large
  return entries.map((entry, i) => {
    const t = times[i];
    const start = base !== undefined && t !== undefined && Number.isFinite(t) ? t - base : undefined;
    return coerceRow(rawRow(entry, start, rules), schema);
  });
}
