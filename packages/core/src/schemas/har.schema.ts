// Schema data for browser traces (HAR). Pure data: decision D-29. Labels follow content.md §2.1 and
// probe-language.md §2.3. A label default is never lowered in place: a change is a new schema id (constraints §1).
import type { Schema } from '../types/labels';

// DOC-GAP: content.md names dictionaries "dic.kinds/1"; the probe grammar writes `dict(kinds)` and only allows a plain
// identifier there, so the keys below are the plain names. The versioned catalogue id is carried by the schema id.
// DOC-GAP: endpoints, hosts and error_codes are vendor-supplied (content.md §3.2); the demo vendor's lists are baked in for P0.
const MAX_BYTES = 2_147_483_647; // CONFIG-GAP: no size ceiling is specified for req_bytes/res_bytes.

export const HAR_SCHEMA: Schema = {
  id: 'har/1',
  source: 'requests',
  fields: [
    { name: 'method', type: { kind: 'dict', dict: 'methods' }, label: 'public' },
    { name: 'status', type: { kind: 'int', min: 0, max: 599 }, label: 'public' },
    { name: 'kind', type: { kind: 'dict', dict: 'kinds' }, label: 'public' },
    { name: 'endpoint', type: { kind: 'dict', dict: 'endpoints' }, label: 'public' },
    { name: 'host', type: { kind: 'dict', dict: 'hosts' }, label: 'public' },
    { name: 'start_ms', type: { kind: 'ms' }, label: 'public' },
    { name: 'duration_ms', type: { kind: 'ms' }, label: 'public' },
    { name: 'req_bytes', type: { kind: 'int', min: 0, max: MAX_BYTES }, label: 'public' },
    { name: 'res_bytes', type: { kind: 'int', min: 0, max: MAX_BYTES }, label: 'public' },
    { name: 'error_code', type: { kind: 'dict', dict: 'error_codes' }, label: 'public' },
    // Presence is Public, value is not (probe-language §2.3).
    { name: 'has_header.*', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // Values: Secret for the three headers that carry credentials; Sealed for every other header, because custom
    // headers often carry identifiers (content.md §2.1: "values of any header not explicitly listed are Sealed").
    { name: 'header.authorization', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'header.cookie', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'header.set-cookie', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'header.*', type: { kind: 'opaque' }, label: 'sealed' },
    // Query-string values often hold emails and identifiers (content.md §2.1).
    { name: 'query.*', type: { kind: 'opaque' }, label: 'sealed' },
    // Bodies are Secret and compared for equality only.
    { name: 'req_body', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'res_body', type: { kind: 'opaque' }, label: 'secret' },
  ],
  dictionaries: {
    methods: ['other', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
    kinds: ['other', 'login', 'logout', 'token_refresh', 'api', 'static'],
    endpoints: [
      'other',
      'auth.login',
      'auth.refresh',
      'auth.logout',
      'users.me',
      'users.orders',
      'orders.create',
      'assets.static',
    ],
    hosts: ['other', 'app', 'api', 'cdn'],
    error_codes: ['none', 'E_AUTH_EXPIRED', 'E_AUTH_INVALID', 'E_RATE_LIMIT', 'E_UPSTREAM', 'E_VALIDATION'],
  },
};
