// Two cheap refusals in front of the inbound web trigger: a probe that is already too old, and a partner that is
// sending too fast (X-T7). It wraps `handleInbound` and does not change it: the acceptance order of P-11 and D-39
// stays in `inbound.ts`, and the size check stays first there (a body over the cap is passed straight through).
//
// Counting is done only after the envelope has been accepted, so a stranger who writes someone else's id in the `from`
// field cannot use up that partner's allowance: the check reads the count, only an authenticated envelope adds to it.
// The answer to a refused request carries a fixed label and nothing the sender wrote.
import { INBOUND_RATE_PER_MIN, MAX_ENVELOPE_BYTES, PROBE_RATE_PER_MIN } from '@veil/core';
import type { Deps } from '../deps';
import { K, isId, isOrg } from '../state/keys';
import { PROBE_EXPIRY_MS, ulidTimeMs } from '../transport/lifetime';
import { handleInbound, type InboundRequest, type InboundResponse } from './inbound';

const WINDOW_MS = 60_000;
const SLOT_TTL_S = 120;

type Kind = 'env' | 'probe';

const refuse = (statusCode: number, error: string, extra: Record<string, string[]> = {}): InboundResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'], ...extra },
  body: JSON.stringify({ error }),
});

/** The outer fields, read only to decide whom to count. Nothing here is trusted or acted on beyond a refusal. */
function peekOuter(raw: string): { from: string; id: string; type: unknown } | undefined {
  try {
    const o: unknown = JSON.parse(raw);
    if (typeof o !== 'object' || o === null) return undefined;
    const { from, id, type } = o as Record<string, unknown>;
    return isOrg(from) && isId(id) ? { from, id, type } : undefined;
  } catch {
    return undefined;
  }
}

// VERIFY IN FORGE: a prefix query sees a key created a moment earlier (the log and the outbox rely on the same thing).
// ponytail: fixed one-minute windows, and the check and the count are separate steps, so a burst that is already in
// flight can overshoot the limit by its own width. The platform's own limit (7,000 invocations a minute) is the hard stop.
const used = async (deps: Deps, from: string, kind: Kind, minute: number): Promise<number> =>
  (await deps.store.list(K.ratePrefix(from, kind, minute))).length;

const count = async (deps: Deps, from: string, kind: Kind, minute: number, id: string): Promise<void> => {
  await deps.store.createIfAbsent(K.rate(from, kind, minute, id), 1, { ttlSeconds: SLOT_TTL_S });
};

/** `handleInbound`, with the probe lifetime and the per-partner rate limits (INBOUND_RATE_PER_MIN, PROBE_RATE_PER_MIN). */
export async function handleInboundGuarded(deps: Deps, req: InboundRequest): Promise<InboundResponse> {
  const raw = req.body ?? '';
  if (req.method !== 'POST' || new TextEncoder().encode(raw).length > MAX_ENVELOPE_BYTES) {
    return handleInbound(deps, req);
  }
  const outer = peekOuter(raw);
  if (outer === undefined) return handleInbound(deps, req); // malformed: the real handler says 400 and writes nothing
  const isProbe = outer.type === 'probe';
  const now = deps.now();
  const minute = Math.floor(now / WINDOW_MS);

  // A probe is a question about a file that is open now. An envelope queued longer ago than the lifetime is refused
  // before anything is decided or charged (I-2: the refusal depends on the clock, never on the data).
  const queuedAt = ulidTimeMs(outer.id);
  if (isProbe && queuedAt !== undefined && now - queuedAt >= PROBE_EXPIRY_MS) {
    deps.log('inbound.rejected', { reason: 'expired' });
    return refuse(410, 'expired');
  }

  if (
    (await used(deps, outer.from, 'env', minute)) >= INBOUND_RATE_PER_MIN ||
    (isProbe && (await used(deps, outer.from, 'probe', minute)) >= PROBE_RATE_PER_MIN)
  ) {
    deps.log('inbound.rejected', { reason: 'rate-limit' });
    return refuse(429, 'rate-limit', { 'Retry-After': [String(WINDOW_MS / 1000)] });
  }

  const res = await handleInbound(deps, req);
  if (res.statusCode === 200) {
    // 200 means authenticated (accepted, or a duplicate of one that was). One key per envelope id: a retry is not counted twice.
    await count(deps, outer.from, 'env', minute, outer.id);
    if (isProbe) await count(deps, outer.from, 'probe', minute, outer.id);
  }
  return res;
}
