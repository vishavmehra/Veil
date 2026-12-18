// P2 Agent Gate over Confluence: how the owner's browser reads the pages it will answer about. The request function is
// injected, so every path asked for is visible here; nothing in the reader can write to Confluence.
import { describe, expect, it, vi } from 'vitest';
import { TRACKER_MAX_RECORDS, TRACKER_PAGE_SIZE } from '../../packages/core/src/config';
import { CONFLUENCE_PAGES_SCHEMA } from '../../packages/core/src/schemas';
import { parseConfluencePages } from '../../packages/parsers/src';
import { fetchPageSnapshot, isSpaceId } from '../../static/shared/confluence-source';
import { TrackerReadError, type TrackerRequest } from '../../static/shared/jira-source';

const NOW = Date.UTC(2026, 11, 18);
const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

/** A fake Confluence: `total` pages, `pageSize` at a time, linked with `_links.next` like the v2 API. */
function fakeConfluence(total: number, pageSize = TRACKER_PAGE_SIZE) {
  const paths: string[] = [];
  const request: TrackerRequest = (path) => {
    paths.push(path);
    const from = Number(new URL(path, 'https://site.example').searchParams.get('cursor') ?? '0');
    const count = Math.max(0, Math.min(pageSize, total - from));
    const results = Array.from({ length: count }, (_, i) => ({
      id: String(from + i + 1),
      status: 'current',
      title: `Page ${from + i + 1}`,
      createdAt: '2026-12-10T00:00:00.000Z',
      version: { number: 2, createdAt: '2026-12-15T00:00:00.000Z' },
    }));
    const next = from + count;
    const body = next < total ? { results, _links: { next: `/wiki/api/v2/pages?cursor=${next}&limit=${pageSize}` } } : { results, _links: {} };
    return Promise.resolve(respond(200, body));
  };
  return { request, paths };
}

describe('fetchPageSnapshot', () => {
  it('asks only for the v2 pages list, as a read', async () => {
    const { request, paths } = fakeConfluence(3);
    await fetchPageSnapshot(request, () => NOW);
    expect(paths).toHaveLength(1);
    const url = new URL(paths[0] ?? '', 'https://site.example');
    expect(url.pathname).toBe('/wiki/api/v2/pages');
    expect(url.searchParams.get('limit')).toBe(String(TRACKER_PAGE_SIZE));
  });

  it('follows the next links, marks each record as a page, and writes a snapshot the parser reads', async () => {
    const { request, paths } = fakeConfluence(250);
    const got = await fetchPageSnapshot(request, () => NOW);
    expect(paths).toHaveLength(3);
    expect(got).toMatchObject({ read: 250, truncated: false });
    const rows = parseConfluencePages(got.text, CONFLUENCE_PAGES_SCHEMA);
    expect(rows).toHaveLength(250);
    expect(rows[0]).toMatchObject({ content_type: 'page', state: 'current', version_count: 2 });
  });

  it('reads at most TRACKER_MAX_RECORDS pages and says it stopped early', async () => {
    const got = await fetchPageSnapshot(fakeConfluence(TRACKER_MAX_RECORDS + 300).request, () => NOW);
    expect(got).toMatchObject({ read: TRACKER_MAX_RECORDS, truncated: true });
  });

  it('refuses a next link that leaves the pages list, instead of following it', async () => {
    const paths: string[] = [];
    const request: TrackerRequest = (path) => {
      paths.push(path);
      return Promise.resolve(respond(200, { results: [{ id: '1' }], _links: { next: '/wiki/rest/api/content?x=1' } }));
    };
    const got = await fetchPageSnapshot(request, () => NOW);
    expect(paths).toHaveLength(1);
    expect(got.truncated).toBe(true);
  });

  it('stops on a repeated next link', async () => {
    const request = vi.fn<TrackerRequest>(() =>
      Promise.resolve(respond(200, { results: [{ id: '1' }], _links: { next: '/wiki/api/v2/pages?cursor=same' } })),
    );
    const got = await fetchPageSnapshot(request, () => NOW);
    expect(request.mock.calls.length).toBeLessThanOrEqual(2);
    expect(got.truncated).toBe(true);
  });

  it('fails with a fixed code: refused, broken, or in the wrong shape', async () => {
    const attempt = (r: TrackerRequest) => fetchPageSnapshot(r, () => NOW).catch((e: unknown) => e);
    const denied = await attempt(() => Promise.resolve(respond(403, { message: 'token-123' })));
    expect(denied).toBeInstanceOf(TrackerReadError);
    expect(denied).toMatchObject({ code: 'denied' });
    expect(await attempt(() => Promise.resolve(respond(500, {})))).toMatchObject({ code: 'failed' });
    expect(await attempt(() => Promise.resolve(respond(200, { results: 'nope' })))).toMatchObject({ code: 'failed' });
    expect((denied as Error).message).not.toContain('token-123');
  });
});

describe('fetchPageSnapshot: what it asks for', () => {
  const first = async (spaceId?: string): Promise<URL> => {
    const { request, paths } = fakeConfluence(1);
    await fetchPageSnapshot(request, () => NOW, spaceId);
    return new URL(paths[0] ?? '', 'https://site.example');
  };

  it('asks oldest first, so a cap cuts the newest pages off, and does not ask for page bodies', async () => {
    const url = await first();
    expect(url.searchParams.get('sort')).toBe('created-date');
    expect(url.searchParams.has('body-format')).toBe(false); // page text is Sealed: nothing can depend on it, so it is not read
    expect(url.searchParams.has('space-id')).toBe(false);
  });

  it('with a space ID, asks for that space only', async () => {
    expect((await first('123456')).searchParams.get('space-id')).toBe('123456');
  });

  it.each(['', ' 12', '12 ', 'ENG', '12,34', '12&status=trashed', '1e5', '-1', '1'.repeat(19), '12/../34', '12\n'])(
    'refuses the space ID %j before any request is made',
    async (id) => {
      const { request, paths } = fakeConfluence(1);
      const got = await fetchPageSnapshot(request, () => NOW, id).catch((e: unknown) => e);
      expect(got).toBeInstanceOf(TrackerReadError);
      expect(got).toMatchObject({ code: 'bad-key' });
      expect(paths).toHaveLength(0);
      expect(isSpaceId(id)).toBe(false);
    },
  );

  it('accepts a number of up to 18 digits as a space ID', () => {
    expect(isSpaceId('1')).toBe(true);
    expect(isSpaceId('9'.repeat(18))).toBe(true);
  });

  it('only ever sends GET paths of the pages list: no write path, no other product', async () => {
    const { request, paths } = fakeConfluence(250);
    await fetchPageSnapshot(request, () => NOW, '42');
    for (const p of paths) expect(p).toMatch(/^\/wiki\/api\/v2\/pages\?/);
  });
});
