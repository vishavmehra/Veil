// P2 Agent Gate: how the data owner's browser reads the issues it will answer questions about. The request function is
// injected (the page passes `forgeRequestJira`; tests pass a fake), so this file holds no Forge import and every path it
// asks for can be seen in a test. It only ever reads: one GET search, paged, for the project of the anchor ticket the
// owner picked. What it reads stays in this page; the engine answers questions about it, the backend never sees it.
import { TRACKER_MAX_RECORDS, TRACKER_PAGE_SIZE } from '../../packages/core/src/config';

/** The part of a `fetch` response this file uses. `requestJira` returns something that fits. */
export interface TrackerResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** Ask the host for one path, as the signed-in person, GET only. */
export type TrackerRequest = (path: string) => Promise<TrackerResponse>;

export type TrackerReadCode = 'bad-key' | 'denied' | 'failed';

// Fixed text per code. The reason is never copied from the response: an error body can quote the data it refused.
const MESSAGES: Record<TrackerReadCode, string> = {
  'bad-key': 'The ticket key is not an issue key',
  denied: 'Jira did not allow this person to read the issues',
  failed: 'The issues could not be read',
};

export class TrackerReadError extends Error {
  readonly code: TrackerReadCode;
  constructor(code: TrackerReadCode) {
    super(MESSAGES[code]);
    this.name = 'TrackerReadError';
    this.code = code;
  }
}

// An issue key as Jira writes it, with the project part captured. Bounded and closed so nothing but a project key can
// reach the query: no quote, space, slash or newline survives this pattern.
const ISSUE_KEY = /^([A-Za-z][A-Za-z0-9_]{0,15})-[1-9][0-9]{0,8}$/;

/** The project an issue key belongs to, or `undefined` when the text is not an issue key. */
export function projectOf(issueKey: string): string | undefined {
  return ISSUE_KEY.exec(issueKey)?.[1];
}

/** The query for the anchor ticket's whole project, oldest first, or `undefined` for a bad key. */
export function issueJql(issueKey: string): string | undefined {
  const project = projectOf(issueKey);
  return project === undefined ? undefined : `project = "${project}" ORDER BY created ASC`;
}

export interface IssueSnapshot {
  /** The snapshot text `parseJiraIssues` reads. Stays in the browser. */
  readonly text: string;
  /** How many issues it holds. */
  readonly read: number;
  /** True when the project had more issues than the cap, or Jira paged oddly, so the rest were not read. */
  readonly truncated: boolean;
}

// A page can come back smaller than asked for, so allow several times the pages the cap needs, then stop.
const MAX_PAGES = 4 * Math.ceil(TRACKER_MAX_RECORDS / TRACKER_PAGE_SIZE);

interface Page {
  readonly issues: readonly unknown[];
  readonly next: string | undefined;
}

function pagePath(jql: string, token: string | undefined): string {
  const base = `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=*all&maxResults=${TRACKER_PAGE_SIZE}`;
  return token === undefined ? base : `${base}&nextPageToken=${encodeURIComponent(token)}`;
}

// Read against the Atlassian OpenAPI spec on 2026-12-18 (Forge docs tool): `GET /rest/api/3/search/jql` is a Current
// operation needing only `read:jira-work`, answers `{ issues, nextPageToken?, isLast }` (no token on the last page), takes
// `fields=*all` and `maxResults`. VERIFY IN FORGE (U-04): not yet seen on a live site through `requestJira`. If the shape
// differs, only this function changes.
function readPage(body: unknown): Page {
  const issues = (body as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues)) throw new TrackerReadError('failed');
  const { nextPageToken, isLast } = body as { nextPageToken?: unknown; isLast?: unknown };
  const next = typeof nextPageToken === 'string' && nextPageToken !== '' && isLast !== true ? nextPageToken : undefined;
  return { issues: issues as unknown[], next };
}

/** One GET: the parsed body, or a `TrackerReadError` with a fixed code (refused, broken, or not JSON). */
export async function getJson(request: TrackerRequest, path: string): Promise<unknown> {
  let res: TrackerResponse;
  try {
    res = await request(path);
  } catch {
    throw new TrackerReadError('failed');
  }
  if (res.status === 401 || res.status === 403) throw new TrackerReadError('denied');
  if (!res.ok) throw new TrackerReadError('failed');
  try {
    return await res.json();
  } catch {
    throw new TrackerReadError('failed');
  }
}

async function getPage(request: TrackerRequest, path: string): Promise<Page> {
  return readPage(await getJson(request, path));
}

/**
 * Read the issues of the anchor ticket's project, page by page, up to `TRACKER_MAX_RECORDS`, and write them as the
 * snapshot `parseJiraIssues` reads. `now` is the fetch time the age buckets are measured from.
 */
export async function fetchIssueSnapshot(
  request: TrackerRequest,
  anchorKey: string,
  now: () => number,
): Promise<IssueSnapshot> {
  const jql = issueJql(anchorKey);
  if (jql === undefined) throw new TrackerReadError('bad-key');
  const issues: unknown[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  let truncated = false;
  for (let pages = 0; ; pages += 1) {
    if (pages >= MAX_PAGES) {
      truncated = true;
      break;
    }
    const page = await getPage(request, pagePath(jql, token));
    const room = TRACKER_MAX_RECORDS - issues.length;
    issues.push(...page.issues.slice(0, room));
    if (page.issues.length > room) truncated = true;
    if (page.next === undefined) break;
    if (issues.length >= TRACKER_MAX_RECORDS || page.issues.length === 0 || seen.has(page.next)) {
      truncated = true;
      break;
    }
    seen.add(page.next);
    token = page.next;
  }
  const text = JSON.stringify({ v: 1, fetchedAt: new Date(now()).toISOString(), issues });
  return { text, read: issues.length, truncated };
}
