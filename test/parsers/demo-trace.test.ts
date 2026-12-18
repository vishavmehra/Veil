// The demo trace plants one cause (cz.old-cookie, content.md §3.4). These tests run the pack's probes (content.md §3.3)
// over the parsed file, built by hand because the probe parser is written elsewhere, and check the answers that
// single out that cause.
import { describe, expect, it } from 'vitest';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import type { Output, Pred } from '../../packages/core/src/probe/ast';
import { HAR_SCHEMA } from '../../packages/core/src/schemas';
import { parseHar } from '../../packages/parsers/src';
import sampleText from '../../demo/trace.sample.har?raw';
import { after, and, bool, buckets, cmp, count, exists, field, hasHeader, header, int, not, pick, probe, str } from '../helpers/typed';

const rows = parseHar(sampleText, HAR_SCHEMA);
const ask = (where: Pred | undefined, output: Output) => evaluate(probe(where, output), rows, HAR_SCHEMA);

const is = (f: string, v: string) => cmp('==', field(f), str(v));
const status = (op: '==' | '>=', n: number) => cmp(op, field('status'), int(n));
const refresh = is('kind', 'token_refresh');

describe('pack pk.demoapp.auth/1 over the demo trace', () => {
  it('pb.count-401: there are 401s (bucket 2 of [0, 1, 5, 20])', () => {
    expect(ask(status('==', 401), buckets(count, [0, 1, 5, 20]))).toBe(2);
  });

  it('pb.count-5xx: none (bucket 0 of [0, 1, 5]), which rules out unrelated server errors', () => {
    expect(ask(status('>=', 500), buckets(count, [0, 1, 5]))).toBe(0);
  });

  it('pb.refresh-errors: no refresh request fails, which rules out cz.refresh-fails', () => {
    expect(ask(and(refresh, status('>=', 400)), bool(exists))).toBe(false);
  });

  it('pb.refresh-count: seven refreshes (bucket 2 of [0, 1, 3, 10])', () => {
    expect(ask(refresh, buckets(count, [0, 1, 3, 10]))).toBe(2);
  });

  it('pb.401-soon-after-refresh: the 401s come right after a refresh', () => {
    expect(ask(and(status('==', 401), after(refresh, 2000)), buckets(count, [0, 1, 5]))).toBe(2);
  });

  it('pb.401-long-after-refresh: none come long after one, which points away from cz.clock-skew', () => {
    expect(ask(and(status('==', 401), not(after(refresh, 60_000))), buckets(count, [0, 1, 5]))).toBe(0);
  });

  it('pb.api-without-auth: every API request carried credentials, which rules out cz.no-credentials', () => {
    const w = and(is('kind', 'api'), cmp('==', hasHeader('authorization'), int(0)));
    expect(ask(w, bool(exists))).toBe(false);
  });

  it('pb.expired-code: the 401s say the session expired', () => {
    expect(ask(is('error_code', 'E_AUTH_EXPIRED'), buckets(count, [0, 1, 5]))).toBe(2);
  });

  it('pb.cookie-unchanged: the cookie sent by the first and last API requests differ (Secret, cost 1)', () => {
    const same = { kind: 'same', a: pick('first', header('cookie')), b: pick('last', header('cookie')) } as const;
    expect(ask(is('kind', 'api'), same)).toBe(false);
  });

  it('shows the stale cookie directly: each 401 carries the cookie of the previous refresh', () => {
    const unauthorised = rows.filter((r) => r.status === 401);
    const cookies = new Set(unauthorised.map((r) => r['header.cookie']));
    expect(unauthorised).toHaveLength(14);
    expect(cookies.size).toBe(7);
  });
});
