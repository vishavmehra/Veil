// P2 Agent Gate over Confluence: how the data owner's browser reads the pages it will answer questions about. Same shape
// as `jira-source.ts`: the request function is injected (the Agent Gate tab passes `forgeRequestConfluence`; tests pass a
// fake), GET only, and what it reads stays in this page. The manifest asks for `read:page:confluence`, which is all
// `GET /wiki/api/v2/pages` needs.
import { TRACKER_MAX_RECORDS, TRACKER_PAGE_SIZE } from '../../packages/core/src/config';
import { getJson, TrackerReadError, type IssueSnapshot, type TrackerRequest } from './jira-source';

// Only links inside the pages list are followed; a `next` that points anywhere else ends the read.
const PAGES_LINK = /^\/wiki\/api\/v2\/pages\?[A-Za-z0-9_=&%.\-~]*$/;
const MAX_PAGES = 4 * Math.ceil(TRACKER_MAX_RECORDS / TRACKER_PAGE_SIZE);

// Read against the Atlassian OpenAPI spec on 2026-12-18 (Forge docs tools, for the Agent Gate tab):
// `GET /wiki/api/v2/pages` needs `read:page:confluence` (granular, Current, the only scope it publishes), takes `limit` up
// to 250, `sort=created-date`, `space-id`, and answers `{ results, _links: { next? } }` with `createdAt`, `version`,
// `spaceId`, `authorId`, `parentId`. VERIFY IN FORGE (U-04): not seen on a live site through `requestConfluence`.
//
// No `body-format`: the page text is Sealed, so no question can depend on it (the gate refuses a probe that names a Sealed
// field), and a site's page bodies would reach the file-size cap long before the pages did. Titles come with the list and
// are Sealed too. Oldest first, as the issue reader orders, so a cap cuts the newest pages off.
const BASE = `/wiki/api/v2/pages?limit=${TRACKER_PAGE_SIZE}&sort=created-date`;
// A Confluence space ID is a number (int64). Nothing else reaches the query.
const SPACE_ID = /^[0-9]{1,18}$/;

/** Whether text is a space ID the reader accepts. The screen checks with this before it enables the button. */
export const isSpaceId = (text: string): boolean => SPACE_ID.test(text);

function resultsOf(body: unknown): { results: unknown[]; next: string | undefined } {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error('shape');
  const next = (body as { _links?: { next?: unknown } })._links?.next;
  return { results: results as unknown[], next: typeof next === 'string' ? next : undefined };
}

/**
 * Read pages, link by link, up to `TRACKER_MAX_RECORDS`, as the snapshot `parseConfluencePages` reads. With a `spaceId`
 * only that space's pages are asked for; without one, every page the signed-in person can see. A `spaceId` that is not a
 * number is a `bad-key` (the screen checks first, so this is the second lock).
 */
export async function fetchPageSnapshot(request: TrackerRequest, now: () => number, spaceId?: string): Promise<IssueSnapshot> {
  if (spaceId !== undefined && !isSpaceId(spaceId)) throw new TrackerReadError('bad-key');
  const pages: unknown[] = [];
  const seen = new Set<string>();
  let path = spaceId === undefined ? BASE : `${BASE}&space-id=${spaceId}`;
  let truncated = false;
  for (let n = 0; ; n += 1) {
    if (n >= MAX_PAGES) {
      truncated = true;
      break;
    }
    const body = await getJson(request, path);
    let page: ReturnType<typeof resultsOf>;
    try {
      page = resultsOf(body);
    } catch {
      throw new TrackerReadError('failed');
    }
    const room = TRACKER_MAX_RECORDS - pages.length;
    for (const p of page.results.slice(0, room)) {
      pages.push(typeof p === 'object' && p !== null ? { ...p, type: 'page' } : p);
    }
    if (page.results.length > room) truncated = true;
    if (page.next === undefined) break;
    if (pages.length >= TRACKER_MAX_RECORDS || !PAGES_LINK.test(page.next) || seen.has(page.next)) {
      truncated = true;
      break;
    }
    seen.add(page.next);
    path = page.next;
  }
  const text = JSON.stringify({ v: 1, fetchedAt: new Date(now()).toISOString(), pages });
  return { text, read: pages.length, truncated };
}
