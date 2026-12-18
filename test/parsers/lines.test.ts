import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { HAR_SCHEMA, LINES_SCHEMA } from '../../packages/core/src/schemas';
import { FileFormatError, parseLines } from '../../packages/parsers/src';
import { bool, buckets, cmp, count, exists, field, probe, str } from '../helpers/typed';

const log = [
  '2026-12-01T10:00:00.000Z INFO auth: session expired for user 8842',
  '2026-12-01T10:00:01.250Z WARN auth: token refresh failed for user 8842',
  '    at Something.method (file.js:10:5)', // continuation line: skipped
  '2026-12-01 10:00:03,500 ERROR api request 1234 completed in 87 ms', // space separator, comma millis, no offset
  '2026-12-01T10:00:04.000+01:00 DEBUG db: something nobody listed',
  'garbage line',
  '',
].join('\n');

describe('parseLines', () => {
  const rows = parseLines(log, LINES_SCHEMA);

  it('skips lines that do not look like log lines', () => {
    expect(rows).toHaveLength(4);
  });

  it('gives every row only keys the schema knows', () => {
    for (const row of rows) for (const key of Object.keys(row)) expect(lookupField(LINES_SCHEMA, key), key).toBeDefined();
  });

  it('reads level, component and the message template into dictionary fields', () => {
    expect(rows[0]).toMatchObject({ level: 'info', component: 'auth', message_template: 'session expired for user {}' });
    expect(rows[1]).toMatchObject({ level: 'warn', component: 'auth', message_template: 'token refresh failed for user {}' });
    expect(rows[2]).toMatchObject({ level: 'error', component: 'api', message_template: 'request {} completed in {} ms' });
  });

  it('puts the variable parts in the Sealed message_args field, never in a Public one', () => {
    expect(rows[0]?.message_args).toBe('8842');
    expect(rows[2]?.message_args).toBe('1234\u001f87');
    expect(rows.every((r) => typeof r.message_template !== 'string' || LINES_SCHEMA.dictionaries.message_templates?.includes(r.message_template))).toBe(true);
  });

  it('turns a value the dictionaries do not list into null', () => {
    expect(rows[3]).toMatchObject({ level: 'debug', component: 'db', message_template: null });
    const odd = parseLines('2026-12-01T10:00:00Z FATAL kernel: x', LINES_SCHEMA)[0];
    expect(odd).toMatchObject({ level: null, component: null, message_template: null });
  });

  it('measures start_ms from the earliest line, reading a missing offset as UTC', () => {
    // The last line is 10:00:04 at +01:00, which is 09:00:04 UTC: the earliest. The others have no offset (UTC).
    expect(rows.map((r) => r.start_ms)).toEqual([3_596_000, 3_597_250, 3_599_500, 0]);
    const utc = parseLines('2026-12-01T10:00:00.000Z INFO auth: a\n2026-12-01 10:00:02,500 INFO auth: b', LINES_SCHEMA);
    expect(utc.map((r) => r.start_ms)).toEqual([0, 2500]);
  });

  it('is independent of the line endings', () => {
    expect(parseLines(log.replace(/\n/g, '\r\n'), LINES_SCHEMA)).toEqual(rows);
  });

  it('returns no rows for an empty file', () => {
    expect(parseLines('', LINES_SCHEMA)).toEqual([]);
  });

  it('refuses a schema of another source', () => {
    expect(() => parseLines(log, HAR_SCHEMA)).toThrow(FileFormatError);
  });

  it('feeds the evaluator', () => {
    const failed = cmp('==', field('message_template'), str('token refresh failed for user {}'));
    const p = probe(failed, bool(exists));
    expect(evaluate({ ...p, ast: { ...p.ast, source: 'lines' } }, rows, LINES_SCHEMA)).toBe(true);
    const errors = probe(cmp('==', field('level'), str('error')), buckets(count, [0, 1, 2]));
    expect(evaluate({ ...errors, ast: { ...errors.ast, source: 'lines' } }, rows, LINES_SCHEMA)).toBe(1);
  });
});
