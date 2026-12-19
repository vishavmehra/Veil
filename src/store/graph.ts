// Teamwork Graph, as the rest of the backend sees it (roadmap P1 item 5). An adapter and nothing more (architecture §4.4):
// no decisions, no wording. Everything above talks to `GraphPort`, so tests use `FakeGraph` in `memory.ts`.
//
// The real SDK object (`graph` from `@forge/teamwork-graph` 5.5.0, approved 2026-12-18) is handed in by `src/runtime.ts`;
// this file imports its types only, so tests never load the package. The connection id comes from the
// `onConnectionChange` handler (`src/graph/connection.ts`), not from the SDK.
import type { types } from '@forge/teamwork-graph';
import type { GraphDocument } from '@veil/core';

/**
 * The part of `graph` that Veil calls: `setObjects(request): Promise<BulkObjectResponse>`
 * (developer.atlassian.com/platform/teamwork-graph/connector-reference/object-operations/set-objects/). Typed against the
 * package, so a `GraphDocument` that is not a valid `types.Object` stops compiling. Verified against the installed
 * package's declarations (`out/types/requests.d.ts`) on 2026-12-18.
 */
export type GraphSdk = Pick<types.TeamWorkGraph, 'setObjects'>;

export interface GraphPort {
  /** This site's own address (`https://name.atlassian.net`), or undefined when it cannot be read. */
  siteUrl(): Promise<string | undefined>;
  /** Writes one object. Throws, naming counts and field keys only, when the platform did not accept it. */
  putObject(connectionId: string, object: GraphDocument): Promise<void>;
}

const MAX_KEYS = 5;
const MAX_ERROR_CHARS = 500; // 200 cut a live rejection off before its reason (B-104)

export function graphPortFrom(sdk: GraphSdk, siteUrl: () => Promise<string | undefined>): GraphPort {
  return {
    siteUrl,
    async putObject(connectionId, object) {
      const res = await sdk.setObjects({ objects: [object], connectionId });
      // The docs say a call can succeed while single objects are rejected, so both are read (best-practices page).
      const rejected = res.results?.rejected ?? [];
      if (res.success && rejected.length === 0) return;
      const fields = rejected
        .flatMap((r) => r.errors ?? [])
        .map((e) => (typeof e.key === 'string' ? e.key : '?'))
        .slice(0, MAX_KEYS);
      const why = typeof res.error === 'string' ? ` error=${res.error.slice(0, MAX_ERROR_CHARS)}` : '';
      throw new Error(
        `graph: setObjects not accepted (success=${String(res.success)} rejected=${rejected.length} fields=${fields.join(',')})${why}`,
      );
    },
  };
}
