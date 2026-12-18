// The faithful-translation check (design-doc §16, English-to-claim): a draft question is read back in plain words from
// its own parsed form, not from the English that produced it, so a person can compare the two before sending.
import { describe, expect, it } from 'vitest';
import { draftFromEnglish } from '../../packages/core/src/agent/english';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { HAR_SCHEMA } from '../../packages/core/src/schemas/har.schema';
import { LINES_SCHEMA } from '../../packages/core/src/schemas/lines.schema';
import { COPY } from '../../static/shared/copy';
import { readBack } from '../../static/shared/readback';

const read = (probe: string): string => readBack(parseProbe(probe));

describe('readBack', () => {
  it('reads the demo question', () => {
    expect(
      read('from requests where status == 401 and after(kind == "token_refresh", within 2000ms) return exists() as bool'),
    ).toBe(
      'Asks whether there are any requests where status is 401 and started at most 2000 ms after another record where kind is "token_refresh".',
    );
  });

  it('reads counts, comparisons and lists', () => {
    expect(read('from requests where status >= 500 return count() in buckets [0, 1, 5]')).toBe(
      'Counts requests where status is at least 500.',
    );
    expect(read('from requests where method in ["GET", "POST"] and duration_ms < 200 return count() in buckets [0, 1]')).toBe(
      'Counts requests where method is one of "GET", "POST" and duration_ms is under 200.',
    );
    expect(read('from requests where status != 404 and status <= 499 and status > 1 return exists() as bool')).toContain(
      'status is not 404 and status is at most 499 and status is over 1',
    );
  });

  it('keeps and/or/not readable, with brackets where the order matters', () => {
    expect(read('from requests where (status == 401 or status == 403) and kind == "api" return exists() as bool')).toContain(
      '(status is 401 or status is 403) and kind is "api"',
    );
    expect(read('from requests where not kind == "static" return exists() as bool')).toContain('not (kind is "static")');
  });

  it('reads header presence and header values in words', () => {
    expect(read('from requests where kind == "api" and has_header("authorization") == 0 return exists() as bool')).toContain(
      'it has no authorization header',
    );
    expect(read('from requests where has_header("cookie") == 1 return exists() as bool')).toContain('it has the cookie header');
    expect(read('from requests where header("cookie") == "abc" return exists() as bool')).toContain(
      'the cookie header value is "abc"',
    );
  });

  it('reads same(...), statistics, picks and groups', () => {
    expect(read('from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool')).toBe(
      'Asks whether the first and the last requests where kind is "api" have the same cookie header value.',
    );
    expect(read('from requests return max(duration_ms) in buckets [0, 100]')).toBe(
      'Takes the max of duration_ms over requests.',
    );
    expect(read('from requests group by kind in ["api", "login"] return count() in buckets [0, 1]')).toBe(
      'Counts requests, grouped by kind.',
    );
    expect(read('from requests return first.kind as dict(kinds)')).toBe('Names the first kind among requests.');
    expect(read('from lines where level == "error" return count() in buckets [0, 1]')).toBe(
      'Counts log lines where level is "error".',
    );
  });

  it('reads back a drafted question without the English that produced it', () => {
    const draft = draftFromEnglish('how many server errors', HAR_SCHEMA).drafts[0];
    expect(draft).toBeDefined();
    expect(read(draft?.text ?? '')).toBe('Counts requests where status is at least 500.');
    const lines = draftFromEnglish('how many error lines from auth', LINES_SCHEMA).drafts[0];
    expect(read(lines?.text ?? '')).toBe('Counts log lines where level is "error" and component is "auth".');
  });

  it('leaves no placeholder showing for any shipped copy it uses', () => {
    for (const [id, text] of Object.entries(COPY)) {
      if (!id.startsWith('tx.read.')) continue;
      expect(text.length, id).toBeGreaterThan(0);
    }
    expect(read('from requests where status == 401 return exists() as bool')).not.toMatch(/[{}]/);
  });
});
