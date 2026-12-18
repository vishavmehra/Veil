// Two (or more) fake sites that can talk to each other through their real inbound handlers. Nothing is mocked above
// the platform adapters: storage, secrets, Jira and HTTP are the in-memory fakes of `src/store/memory.ts`.
// This file deliberately does not import `src/index.ts`, `src/runtime.ts` or `src/store/vkey.ts` (they need Forge or a
// built circuit key).
import { randomBytes } from '@veil/crypto';
import type { Deps, Vkey } from '../../src/deps';
import { HANDLERS } from '../../src/resolvers';
import { siteIdentity } from '../../src/state/identity';
import {
  fakePlatform,
  memorySecrets,
  MemoryStore,
  type FakePlatform,
  type SentRequest,
} from '../../src/store/memory';
import { handleInbound } from '../../src/webtrigger/inbound';

export interface Site {
  name: string;
  url: string;
  deps: Deps;
  store: MemoryStore;
  platform: FakePlatform;
  /** Mutable clock, epoch ms. */
  clock: { now: number };
  /** Every `deps.log` line, as text, so a test can assert what never gets logged. */
  logs: string[];
  /** Forge variables by name (provider keys, model names). */
  env: Record<string, string>;
  /** What the fake Groth16 check says. */
  verdict: { ok: boolean };
  vkey: { value: Vkey | undefined };
  /** While true, requests to this site's inbound URL fail with a network error. */
  down: { value: boolean };
}

const START = Date.UTC(2026, 11, 17, 9, 0, 0);

export function makeSite(name: string): Site {
  const url = `https://${name}.webtrigger.atlassian.app/public/token-${name}`;
  const store = new MemoryStore();
  const clock = { now: START };
  store.nowMs = () => clock.now;
  const platform = fakePlatform(url);
  const logs: string[] = [];
  const env: Record<string, string> = {};
  const verdict = { ok: true };
  const vkey: { value: Vkey | undefined } = { value: undefined };
  const deps: Deps = {
    store,
    secrets: memorySecrets(),
    platform,
    now: () => clock.now,
    rand: randomBytes,
    env: (n) => env[n],
    log: (event, meta) => void logs.push(JSON.stringify({ event, ...meta })),
    loadVkey: async () => vkey.value,
    verifyGroth16: async () => verdict.ok,
  };
  return { name, url, deps, store, platform, clock, logs, env, verdict, vkey, down: { value: false } };
}

/** Wires each site's HTTP so a request to a peer's inbound URL runs that peer's real inbound handler. */
export function connect(...sites: Site[]): void {
  for (const from of sites) {
    from.platform.http.responder = async (req: SentRequest) => {
      const to = sites.find((s) => req.url === s.url);
      if (to === undefined || to.down.value) throw new Error('network: unreachable');
      const res = await handleInbound(to.deps, { method: req.method, body: req.body });
      return { status: res.statusCode, text: res.body };
    };
  }
}

export const orgOf = async (s: Site): Promise<string> => (await siteIdentity(s.deps)).org;

export const call = <N extends keyof typeof HANDLERS>(
  s: Site,
  name: N,
  req: Parameters<(typeof HANDLERS)[N]>[1],
  ctx: Parameters<(typeof HANDLERS)[N]>[2] = {},
): ReturnType<(typeof HANDLERS)[N]> =>
  (HANDLERS[name] as (d: Deps, r: unknown, c: unknown) => unknown)(s.deps, req, ctx) as ReturnType<
    (typeof HANDLERS)[N]
  >;

/** Full pairing, as two administrators would do it (flow §1.1). Both sites end `active`. */
export async function pair(a: Site, b: Site): Promise<{ orgA: string; orgB: string }> {
  connect(a, b);
  const invite = await call(a, 'partner.invite', {});
  await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
  const orgA = await orgOf(a);
  const orgB = await orgOf(b);
  await call(a, 'partner.confirm', { partner: orgB });
  await call(b, 'partner.confirm', { partner: orgA });
  return { orgA, orgB };
}

export const SCOPE = 'ticket:ACME-12';
/** A Public probe: costs nothing, buckets of a public field. */
export const PUBLIC_PROBE = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';
/** A Secret-touching probe: `same` costs one bit. */
export const SECRET_PROBE =
  'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool';
/** Refused: a Sealed field in the result. */
export const SEALED_PROBE =
  'from requests return same(first.header("x-user-id"), last.header("x-user-id")) as bool';

/** Sends a probe from `from` to the paired `to` and returns its id. */
export async function ask(from: Site, toOrg: string, text: string, scope = SCOPE, schemaId = 'har/1'): Promise<string> {
  return (await call(from, 'probe.send', { partner: toOrg, text, schemaId, scope })).probeId;
}
