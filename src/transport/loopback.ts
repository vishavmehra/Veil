// Loopback for the guided demo (demo-script §1, D-51): one site plays both companies. The "partner" is this site
// itself, and the "network hop" to it is a direct call of the same inbound handler the web trigger runs. Everything
// else is the ordinary path: the outbox builds, signs and seals the envelope, the inbound handler checks size,
// recipient, sender, signature, sequence and idempotency (P-11) before any body is opened, and only then does the gate
// decide and charge (P-14). Nothing is skipped; only the HTTP request is replaced.
//
// Failing closed: the marker below is not a URL `fetch` can open. If a Deps without this wrapper ever tried to send to
// it, the send would throw and the envelope would stay in the outbox; nothing could leave the site.
import type { Deps } from '../deps';
import type { Http } from '../store/platform';
import type { InboundRequest, InboundResponse } from '../webtrigger/inbound';

/**
 * The `inboundUrl` of the loopback partner. Duplicated in `static/shared/demo.ts` because the browser bundle may not
 * import from `src/`; `test/backend/loopback.test.ts` asserts the two are equal.
 */
export const LOOPBACK_URL = 'veil-loopback://this-site';

/** What the web trigger calls with a request: `handleInboundGuarded` in production. */
export type InboundHandler = (deps: Deps, req: InboundRequest) => Promise<InboundResponse>;

/**
 * `deps` with its HTTP post routed in-process when the target is `LOOPBACK_URL`. Everything else, including every
 * request to a real partner, goes to the platform unchanged. The handler runs with the wrapped deps too, so a reply it
 * sends (a refusal notice, an answer) also takes the loopback path.
 */
export function withLoopback(deps: Deps, handle: InboundHandler): Deps {
  const base: Http = deps.platform.http;
  const http: Http = {
    get: (url, timeoutMs) => base.get(url, timeoutMs),
    post: async (url, body, headers, timeoutMs) => {
      if (url !== LOOPBACK_URL) return base.post(url, body, headers, timeoutMs);
      const res = await handle(wired, { method: 'POST', body });
      return { status: res.statusCode, text: res.body };
    },
  };
  const wired: Deps = { ...deps, platform: { ...deps.platform, http } };
  return wired;
}
