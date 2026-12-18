// Platform calls other than storage: outbound HTTP (partner web triggers, model providers), this site's own inbound
// URL, and the few Jira REST reads and writes Veil needs. Adapters only, no logic (architecture §4.4); everything
// above talks to the interfaces, so tests use the fakes in `memory.ts`.
import { asApp, asUser, fetch, route, webTrigger } from '@forge/api';

export interface HttpResult {
  status: number;
  text: string;
}

export interface Http {
  get(url: string, timeoutMs?: number): Promise<HttpResult>;
  post(url: string, body: string, headers?: Record<string, string>, timeoutMs?: number): Promise<HttpResult>;
}

/** What Veil needs from one Jira issue. No free text beyond the summary the issue's own owner wrote. */
export interface IssueFacts {
  key: string;
  summary: string;
  resolved: boolean;
  /**
   * When the issue was resolved (epoch ms): Jira's `resolutiondate`. Null when unresolved or when Jira gave no readable date.
   * Optional so a fake or an older read may omit it. It only dates the supplier's completion leaf (P2); the caller falls back
   * to its own clock when it is missing, and the leaf keeps the day only.
   */
  resolvedAt?: number | null;
  /** Remaining estimate in seconds, or null when the issue has none. */
  remainingSeconds: number | null;
  /** Keys of issues that block this one (this issue "is blocked by" them). */
  blockedBy: string[];
  /** Keys of issues this one blocks. */
  blocks: string[];
  /**
   * The assignee's Jira account id, or null when nobody is assigned. Optional so a fake or an older read may omit it.
   * It goes only into the staffing figure's numbering (`buildGraph`) and is never stored or sent.
   */
  assignee?: string | null;
}

export interface JiraPort {
  /**
   * One issue's facts. `as: 'user'` reads with the invoking user's own permissions (so a plan cannot be built from
   * issues that person may not see); `'app'` reads as the app, for triggers and jobs that have no user.
   */
  getIssue(key: string, as?: 'app' | 'user'): Promise<IssueFacts | undefined>;
  /** True if the user running this call is a Jira administrator. */
  isAdmin(): Promise<boolean>;
  addComment(key: string, text: string): Promise<void>;
}

/** What came back from a partner's domain. `tooLarge` is set when the adapter refused to read the body (it is not the file). */
export interface FileResult extends HttpResult {
  tooLarge?: true;
}

export interface Platform {
  http: Http;
  jira: JiraPort;
  /** This site's own web trigger URL: the address partners send envelopes to. */
  inboundUrl(): Promise<string>;
  /**
   * One GET of `https://<domain>/.well-known/veil-identity.json` (roadmap §2.2 #8), nothing else. Absent when this build
   * may not make that request (the manifest has no egress for it, `DOMAIN_LOOKUP_EGRESS`), so the domain check is offered
   * nowhere and the fingerprint comparison is all there is. The caller has already built the URL from a normalised domain.
   */
  fetchIdentityFile?(url: string, limits: { timeoutMs: number; maxBytes: number }): Promise<FileResult>;
  /**
   * One POST of a time-stamp request (RFC 3161, 59 bytes: a SHA-256 digest and nothing else) to the public time-stamp service,
   * and its reply as bytes (roadmap §2.2 #10). Absent when this build may not make that request (`ANCHOR_EGRESS`), and then no
   * head is anchored and everything else is unchanged. The caller has built the request from a head's digest.
   */
  fetchTimestamp?(url: string, request: Uint8Array, limits: { timeoutMs: number; maxBytes: number }): Promise<TimestampResult>;
}

/** What came back from the time-stamp service. `tooLarge` is set when the adapter refused to read the body. */
export interface TimestampResult {
  status: number;
  body: Uint8Array;
  tooLarge?: true;
}

/**
 * NEEDS OWNER APPROVAL (roadmap §2.2 #8). The domain check fetches a web site that an administrator names, so no fixed
 * address can be written in the manifest: it needs `permissions.external.fetch.backend` to allow every host, or customer-
 * managed egress (docs/plans/agent-notes/p1-domain-identity.md §5). When false, the adapter below is not attached, the
 * Veil page shows no domain field, and pairing is confirmed by comparing fingerprints. The approval commit sets it to
 * true together with the manifest entry (revert that commit to turn the lookup off); `test/backend/domain-egress.test.ts`
 * fails if only one of the two moves.
 */
export const DOMAIN_LOOKUP_EGRESS: boolean = true;

/**
 * OWNER APPROVED 2026-12-18 (roadmap §2.2 #10, public anchoring). The anchoring sends one SHA-256 digest of a signed log head to
 * a public RFC 3161 time-stamp service (`ANCHOR_URL` in core config) and keeps the reply. The manifest names the service's host
 * under `permissions.external.fetch.backend`; when false the adapter below is not attached and nothing is anchored.
 * `test/backend/anchor-egress.test.ts` fails if this switch, the manifest and the configured address disagree.
 */
export const ANCHOR_EGRESS: boolean = true;

/**
 * The one request: POST of the time-stamp request bytes with the two content types the protocol names, no cookie, no token, no
 * word about this site. A redirect is an error, and a reply longer than `maxBytes` is not read into the result.
 * VERIFY IN FORGE: `fetch` from @forge/api sends an `ArrayBuffer` body byte for byte (its `RequestInit.body` type lists one),
 * returns the reply through `arrayBuffer()`, and a request to a host named in the manifest resolves. If the reply is mangled the
 * stored receipt would not agree with its digest, `recordFromReceipt` would refuse it, and nothing wrong would be kept.
 */
export async function forgeFetchTimestamp(
  url: string,
  request: Uint8Array,
  { timeoutMs, maxBytes }: { timeoutMs: number; maxBytes: number },
): Promise<TimestampResult> {
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
    body: request.buffer.slice(request.byteOffset, request.byteOffset + request.byteLength) as ArrayBuffer,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { status: res.status, body: new Uint8Array(0), tooLarge: true };
  const bytes = await readCapped(res, maxBytes);
  return bytes === undefined ? { status: res.status, body: new Uint8Array(0), tooLarge: true } : { status: res.status, body: bytes };
}

/**
 * The one request: GET, no body, no cookie, no token, no word about this site. A redirect is an error (the file must be
 * served from the domain itself), and a body longer than `maxBytes` is not read into the result.
 * VERIFY IN FORGE (U-17): `fetch` from @forge/api honours `redirect: 'error'` and `headers.get('content-length')`, and a
 * request to a host the manifest allows (`*`) resolves. If `redirect` is ignored the check is still sound: the answer is
 * judged by the signature and the keys, not by where it came from.
 */
export async function forgeFetchIdentityFile(
  url: string,
  { timeoutMs, maxBytes }: { timeoutMs: number; maxBytes: number },
): Promise<FileResult> {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { status: res.status, text: '', tooLarge: true };
  const bytes = await readCapped(res, maxBytes);
  if (bytes === undefined) return { status: res.status, text: '', tooLarge: true };
  return { status: res.status, text: new TextDecoder().decode(bytes) };
}

/** What `readCapped` needs of a response. `@forge/api`'s own `Response` type does not declare `body`, the runtime may have it. */
interface StreamedBody {
  // `getReader` is optional: a Node stream (what a node-fetch style `fetch` hands back) has none, and then the body is read whole.
  body?: { getReader?(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * The body, or undefined once it is longer than `maxBytes`. Read chunk by chunk and abandoned at the cap, so a host that
 * sends without end (no Content-Length, or a false one) cannot fill this function's memory before the timeout. A response
 * without a stream is read whole, as before.
 */
async function readCapped(res: StreamedBody, maxBytes: number): Promise<Uint8Array | undefined> {
  const reader = res.body?.getReader?.();
  if (reader === undefined) {
    const whole = new Uint8Array(await res.arrayBuffer());
    return whole.byteLength > maxBytes ? undefined : whole;
  }
  const out = new Uint8Array(maxBytes);
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || value === undefined) return out.subarray(0, used);
    if (used + value.byteLength > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    out.set(value, used);
    used += value.byteLength;
  }
}

// VERIFY IN FORGE (U-08): the link type is named "Blocks" with inward "is blocked by" on a fresh site. If false: add a
// configurable mapping; until then a site with another name gets a graph with no edges, which proves a looser bound.
const BLOCKS_LINK = 'Blocks';

/** The module key of the inbound web trigger in manifest.yml. */
export const INBOUND_MODULE_KEY = 'veil-inbound';

interface RawIssue {
  fields?: {
    summary?: unknown;
    resolution?: unknown;
    resolutiondate?: unknown;
    timetracking?: { remainingEstimateSeconds?: unknown };
    assignee?: { accountId?: unknown } | null;
    issuelinks?: {
      type?: { name?: unknown };
      inwardIssue?: { key?: unknown };
      outwardIssue?: { key?: unknown };
    }[];
  };
}

function factsOf(key: string, raw: RawIssue): IssueFacts {
  const f = raw.fields ?? {};
  const blockedBy: string[] = [];
  const blocks: string[] = [];
  for (const link of f.issuelinks ?? []) {
    if (link.type?.name !== BLOCKS_LINK) continue;
    // In Jira an entry with `inwardIssue` reads "this issue <inward text> that one": "is blocked by".
    if (typeof link.inwardIssue?.key === 'string') blockedBy.push(link.inwardIssue.key);
    if (typeof link.outwardIssue?.key === 'string') blocks.push(link.outwardIssue.key);
  }
  const secs = f.timetracking?.remainingEstimateSeconds;
  // Jira writes offsets as `+0000`; `Date.parse` is only specified for `+00:00` (the same rewrite as static/shared/track-record).
  const when = typeof f.resolutiondate === 'string' ? Date.parse(f.resolutiondate.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : Number.NaN;
  return {
    key,
    summary: typeof f.summary === 'string' ? f.summary : '',
    resolved: f.resolution !== null && f.resolution !== undefined,
    resolvedAt: Number.isNaN(when) ? null : when,
    remainingSeconds: typeof secs === 'number' && Number.isFinite(secs) ? secs : null,
    blockedBy,
    blocks,
    assignee: typeof f.assignee?.accountId === 'string' ? f.assignee.accountId : null,
  };
}

export function forgePlatform(): Platform {
  const abortAfter = (ms?: number) => (ms === undefined ? {} : { signal: AbortSignal.timeout(ms) });
  return {
    http: {
      // VERIFY IN FORGE (U-03): `fetch` from @forge/api reaches `*.webtrigger.atlassian.app` once the manifest
      // declares it under permissions.external.fetch.backend, and reaches the model hosts likewise.
      async get(url, timeoutMs) {
        const res = await fetch(url, { method: 'GET', ...abortAfter(timeoutMs) });
        return { status: res.status, text: await res.text() };
      },
      async post(url, body, headers, timeoutMs) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body,
          ...abortAfter(timeoutMs),
        });
        return { status: res.status, text: await res.text() };
      },
    },
    jira: {
      async getIssue(key, as = 'app') {
        // VERIFY IN FORGE (U-04): scope read:jira-work covers this read; field ids `timetracking` and `issuelinks`.
        // VERIFY IN FORGE (U-04, P1 staffing): the `assignee` field is `{ accountId }`, or null when unassigned.
        // VERIFY IN FORGE (U-04, P2 completion): `resolutiondate` reads under read:jira-work and looks like
        // `2026-12-23T09:30:00.000+0000`; if the value is missing the caller dates the completion with its own clock.
        // VERIFY IN FORGE (U-04, SEC-05): `asUser().requestJira` from a resolver reads with the invoking user's
        // permissions (as `mypermissions` below does), and answers 404 for an issue that user cannot browse.
        const client = as === 'user' ? asUser() : asApp();
        const res = await client.requestJira(
          route`/rest/api/3/issue/${key}?fields=summary,resolution,resolutiondate,timetracking,issuelinks,assignee`,
        );
        if (res.status === 404) return undefined;
        if (!res.ok) throw new Error(`jira: issue read failed with status ${res.status}`);
        return factsOf(key, (await res.json()) as RawIssue);
      },
      async isAdmin() {
        // VERIFY IN FORGE (U-04): `mypermissions` as the invoking user, readable with scope read:jira-work.
        // If false: use the module's `displayConditions` or the Jira group API instead.
        const res = await asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
        if (!res.ok) return false;
        const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: unknown } } };
        return body.permissions?.ADMINISTER?.havePermission === true;
      },
      async addComment(key, text) {
        // VERIFY IN FORGE (U-04): scope write:jira-work; v3 comments take an Atlassian Document Format body.
        const body = {
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
        };
        const res = await asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`jira: comment failed with status ${res.status}`);
      },
    },
    // VERIFY IN FORGE (U-03): `webTrigger.getUrl(moduleKey)` returns this installation's v2 URL.
    inboundUrl: () => webTrigger.getUrl(INBOUND_MODULE_KEY),
    ...(DOMAIN_LOOKUP_EGRESS ? { fetchIdentityFile: forgeFetchIdentityFile } : {}),
    ...(ANCHOR_EGRESS ? { fetchTimestamp: forgeFetchTimestamp } : {}),
  };
}

/**
 * This site's own address, for the link in a Teamwork Graph object (`src/graph/publish.ts`). Not part of `Platform`: only
 * the graph path needs it. Undefined when Jira does not say.
 * VERIFY IN FORGE (U-04): `GET /rest/api/3/serverInfo` answers an app call with `baseUrl` (`https://name.atlassian.net`)
 * under the scopes already declared. The Jira REST page for it could not be read from here. If it answers another host
 * (the API gateway), `verifiedBoundObject` refuses the address and the write is skipped, logged as `graph.skipped`.
 */
export async function jiraSiteUrl(): Promise<string | undefined> {
  const res = await asApp().requestJira(route`/rest/api/3/serverInfo`);
  if (!res.ok) return undefined;
  const body = (await res.json()) as { baseUrl?: unknown };
  return typeof body.baseUrl === 'string' ? body.baseUrl : undefined;
}
