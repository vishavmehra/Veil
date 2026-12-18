// P2 Agent Gate: how the data owner's browser reads the issues it will answer about. The request function is injected, so
// every path asked for is visible here; nothing in the reader can write to Jira, and a key that is not an issue key never
// reaches a path.
import { describe, expect, it, vi } from 'vitest';
import { TRACKER_MAX_RECORDS, TRACKER_PAGE_SIZE } from '../../packages/core/src/config';
import { JIRA_ISSUES_SCHEMA } from '../../packages/core/src/schemas';
import { parseJiraIssues } from '../../packages/parsers/src';
import {
  fetchIssueSnapshot,
  issueJql,
  projectOf,
  TrackerReadError,
  type TrackerRequest,
} from '../../static/shared/jira-source';

const NOW = Date.UTC(2026, 11, 18, 0, 0, 0);
const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

/** A fake Jira: `total` issues, served `pageSize` at a time with `nextPageToken`, the way the enhanced search does. */
function fakeJira(total: number, pageSize = TRACKER_PAGE_SIZE) {
  const paths: string[] = [];
  const request: TrackerRequest = (path) => {
    paths.push(path);
    const url = new URL(path, 'https://site.example');
    const token = url.searchParams.get('nextPageToken');
    const from = token === null ? 0 : Number(token.replace('tok-', ''));
    const size = Math.min(pageSize, Number(url.searchParams.get('maxResults')));
    const issues = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => ({
      id: String(from + i + 1),
      key: `ACME-${from + i + 1}`,
      fields: { status: { statusCategory: { key: 'done' } }, created: '2026-12-01T00:00:00.000+0000' },
    }));
    const next = from + issues.length;
    return Promise.resolve(respond(200, next < total ? { issues, nextPageToken: `tok-${next}` } : { issues, isLast: true }));
  };
  return { request, paths };
}

describe('projectOf and issueJql', () => {
  it('takes the project from an issue key, and writes a JQL that names only that project', () => {
    expect(projectOf('ACME-12')).toBe('ACME');
    expect(projectOf('Ab_1-7')).toBe('Ab_1');
    expect(issueJql('ACME-12')).toBe('project = "ACME" ORDER BY created ASC');
  });

  it.each(['', 'ACME', 'ACME-0', '-12', 'ACME-12 OR project = SECRET', 'AC"ME-1', 'ACME-1; DROP', '../ACME-1', 'ACME-1\n', '1ACME-1'])(
    'refuses %j, so nothing odd can reach a query',
    (key) => {
      expect(projectOf(key)).toBeUndefined();
      expect(issueJql(key)).toBeUndefined();
    },
  );
});

describe('fetchIssueSnapshot', () => {
  it('asks only for the enhanced issue search, as a read, for the anchor ticket\'s project', async () => {
    const { request, paths } = fakeJira(3);
    await fetchIssueSnapshot(request, 'ACME-1', () => NOW);
    expect(paths).toHaveLength(1);
    const url = new URL(paths[0] ?? '', 'https://site.example');
    expect(url.pathname).toBe('/rest/api/3/search/jql');
    expect(url.searchParams.get('jql')).toBe('project = "ACME" ORDER BY created ASC');
    expect(url.searchParams.get('maxResults')).toBe(String(TRACKER_PAGE_SIZE));
    expect(url.searchParams.get('fields')).toBe('*all');
    expect([...url.searchParams.keys()].sort()).toEqual(['fields', 'jql', 'maxResults']);
  });

  it('follows the page tokens until the last page, in order, and counts what it read', async () => {
    const { request, paths } = fakeJira(250);
    const got = await fetchIssueSnapshot(request, 'ACME-1', () => NOW);
    expect(paths).toHaveLength(3);
    expect(new URL(paths[1] ?? '', 'https://x.example').searchParams.get('nextPageToken')).toBe('tok-100');
    expect(got.read).toBe(250);
    expect(got.truncated).toBe(false);
  });

  it('writes a snapshot the parser reads: the issues and the time they were fetched', async () => {
    const got = await fetchIssueSnapshot(fakeJira(5).request, 'ACME-1', () => NOW);
    expect(JSON.parse(got.text)).toMatchObject({ v: 1, fetchedAt: new Date(NOW).toISOString() });
    const rows = parseJiraIssues(got.text, JIRA_ISSUES_SCHEMA);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ status: 'done', created_age: 'month' });
  });

  it('reads at most TRACKER_MAX_RECORDS records and says it stopped early', async () => {
    const got = await fetchIssueSnapshot(fakeJira(TRACKER_MAX_RECORDS + 700).request, 'ACME-1', () => NOW);
    expect(got.read).toBe(TRACKER_MAX_RECORDS);
    expect(got.truncated).toBe(true);
    expect(JSON.parse(got.text).issues).toHaveLength(TRACKER_MAX_RECORDS);
  });

  it('is not truncated when the project has exactly TRACKER_MAX_RECORDS issues', async () => {
    const got = await fetchIssueSnapshot(fakeJira(TRACKER_MAX_RECORDS).request, 'ACME-1', () => NOW);
    expect(got).toMatchObject({ read: TRACKER_MAX_RECORDS, truncated: false });
  });

  it('reads an empty project as an empty snapshot', async () => {
    const got = await fetchIssueSnapshot(fakeJira(0).request, 'ACME-1', () => NOW);
    expect(got).toMatchObject({ read: 0, truncated: false });
  });

  it('stops when Jira repeats a page token instead of looping', async () => {
    const request: TrackerRequest = () => Promise.resolve(respond(200, { issues: [{ id: '1', fields: {} }], nextPageToken: 'same' }));
    const spy = vi.fn(request);
    const got = await fetchIssueSnapshot(spy, 'ACME-1', () => NOW);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(got.truncated).toBe(true);
  });

  it('does not send a request for a key that is not an issue key', async () => {
    const spy = vi.fn();
    await expect(fetchIssueSnapshot(spy, 'ACME-1 OR 1=1', () => NOW)).rejects.toMatchObject({ code: 'bad-key' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('fails with a fixed code and message, never quoting the answer: refused, broken, or in the wrong shape', async () => {
    const attempt = (r: TrackerRequest) => fetchIssueSnapshot(r, 'ACME-1', () => NOW).catch((e: unknown) => e);
    const denied = await attempt(() => Promise.resolve(respond(403, { errorMessages: ['token-123 is secret'] })));
    expect(denied).toBeInstanceOf(TrackerReadError);
    expect(denied).toMatchObject({ code: 'denied' });
    const broken = await attempt(() => Promise.resolve(respond(500, {})));
    expect(broken).toMatchObject({ code: 'failed' });
    const odd = await attempt(() => Promise.resolve(respond(200, { issues: 'not a list' })));
    expect(odd).toMatchObject({ code: 'failed' });
    const down = await attempt(() => Promise.reject(new Error('socket token-123')));
    expect(down).toMatchObject({ code: 'failed' });
    for (const e of [denied, broken, odd, down]) expect((e as Error).message).not.toContain('token-123');
  });
});
