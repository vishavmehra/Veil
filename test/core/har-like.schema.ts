// A HAR-like schema for core tests only. The real HAR schema lives in packages/core (another task).
import type { Schema } from '../../packages/core/src/types/labels';
import type { Probe } from '../../packages/core/src/types/probe';

export const HAR: Schema = {
  id: 'har-test/1',
  source: 'requests',
  fields: [
    { name: 'status', type: { kind: 'int', min: 0, max: 999 }, label: 'public' },
    { name: 'kind', type: { kind: 'dict', dict: 'kinds' }, label: 'public' },
    { name: 'endpoint', type: { kind: 'dict', dict: 'endpoints' }, label: 'public' },
    { name: 'duration_ms', type: { kind: 'ms' }, label: 'public' },
    { name: 'error_code', type: { kind: 'dict', dict: 'error_codes' }, label: 'public' },
    { name: 'req_body', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'res_body', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'header.*', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'has_header.*', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    { name: 'query.*', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    kinds: ['api', 'token_refresh', 'static', 'other'],
    endpoints: ['login', 'token.refresh', 'api.user'],
    error_codes: ['E_AUTH_EXPIRED', 'E_RATE_LIMIT'],
  },
};

export const SENDER = 'org-vendor';

export function probeOf(text: string, schemaId: string = HAR.id): Probe {
  return { id: 'p-1', text, schemaId, sender: SENDER, sig: 'sig' };
}

/** probe-language.md §5.4 worked examples 1-10 (11 is a parse refusal), with expected label and cost. */
export const WORKED: { n: number; text: string; label: 'public' | 'secret' | 'sealed'; cost?: number }[] = [
  {
    n: 1,
    text: 'from requests where status == 401 return count() in buckets [0,1,5,20]',
    label: 'public',
    cost: 0,
  },
  {
    n: 2,
    text: 'from requests where kind == "token_refresh" return p95(duration_ms) in buckets [0,200,1000,5000]',
    label: 'public',
    cost: 0,
  },
  {
    n: 3,
    text: 'from requests where has_header("authorization") == 0 and kind == "api" return exists() as bool',
    label: 'public',
    cost: 0,
  },
  {
    n: 4,
    text: 'from requests where header("authorization") == "Bearer abc" return exists() as bool',
    label: 'secret',
    cost: 1,
  },
  {
    n: 5,
    text: 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool',
    label: 'secret',
    cost: 1,
  },
  {
    n: 6,
    text: 'from requests where status == 401 and after(header("set-cookie") != header("cookie"), within 2000ms) return count() in buckets [0,1,5]',
    label: 'secret',
    cost: 2,
  },
  {
    n: 7,
    text: 'from requests where req_body == res_body return p95(duration_ms) in buckets [0,100,1000]',
    label: 'secret',
  },
  { n: 8, text: 'from requests where query("email") == "a@b.c" return exists() as bool', label: 'sealed' },
  {
    n: 9,
    text: 'from requests where status >= 500 group by endpoint in ["login","token.refresh"] return count() in buckets [0,1,10]',
    label: 'public',
    cost: 0,
  },
  {
    n: 10,
    text: 'from requests where res_body == req_body group by endpoint in ["login","token.refresh"] return count() in buckets [0,1]',
    label: 'secret',
    cost: 3,
  },
];

/** content.md pack probes (lines 222-231), with the label and cost the pack table states. */
export const PACK: { id: string; text: string; label: 'public' | 'secret'; cost: number }[] = [
  {
    id: 'pb.count-401',
    text: 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.count-5xx',
    text: 'from requests where status >= 500 return count() in buckets [0, 1, 5]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.refresh-errors',
    text: 'from requests where kind == "token_refresh" and status >= 400 return exists() as bool',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.refresh-count',
    text: 'from requests where kind == "token_refresh" return count() in buckets [0, 1, 3, 10]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.401-soon-after-refresh',
    text: 'from requests where status == 401 and after(kind == "token_refresh", within 2000ms) return count() in buckets [0, 1, 5]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.401-long-after-refresh',
    text: 'from requests where status == 401 and not after(kind == "token_refresh", within 60000ms) return count() in buckets [0, 1, 5]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.api-without-auth',
    text: 'from requests where kind == "api" and has_header("authorization") == 0 return exists() as bool',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.cookie-unchanged',
    text: 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool',
    label: 'secret',
    cost: 1,
  },
  {
    id: 'pb.expired-code',
    text: 'from requests where error_code == "E_AUTH_EXPIRED" return count() in buckets [0, 1, 5]',
    label: 'public',
    cost: 0,
  },
  {
    id: 'pb.old-cookie-after-refresh',
    text: 'from requests where status == 401 and after(header("set-cookie") != header("cookie"), within 2000ms) return exists() as bool',
    label: 'secret',
    cost: 1,
  },
];
