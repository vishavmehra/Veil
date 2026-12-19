// Rovo agent actions (manifest `action` modules). They are thin: each calls the same resolver code the panel uses,
// so a probe the agent asks goes through the normal gate on the other side (D-21). Neither action reads a file.
import { isOrg, isScope } from '../state/keys';
import type { Deps } from '../deps';
import { agentNext } from '../resolvers/agent';
import { mcpSendProbe, type McpContext } from './mcp-tools';
import { schemaIdOfText } from './pack';

/** VERIFY IN FORGE (U-09): a Rovo action function receives its declared inputs as the first argument. */
export interface NextProbePayload {
  scope?: unknown;
  /** The kind of the ticket's file (a schema id). Absent: the request-log pack, as before desks existed. */
  schema?: unknown;
}

export interface AskProbePayload {
  partner?: unknown;
  scope?: unknown;
  text?: unknown;
  /** The kind of the ticket's file when the text is not one of a pack's (a model's draft). Absent: read from the pack that holds the text. */
  schema?: unknown;
}

export async function nextProbeAction(
  deps: Deps,
  payload: NextProbePayload,
): Promise<{ probeText?: string; diagnosis?: string }> {
  if (!isScope(payload.scope)) throw new Error('agent: scope must look like ticket:ACME-12');
  // SEC-05: a Rovo run has no panel and no person, so no ticket text goes to a model.
  const { schema } = payload;
  if (schema !== undefined && typeof schema !== 'string') throw new Error('agent: schema must be a schema id');
  return agentNext(deps, schema === undefined ? { scope: payload.scope } : { scope: payload.scope, schemaId: schema }, {}, 'never');
}

/**
 * `veil-ask-probe`. Live check 3 (2026-12-19), security finding: it sent for any ticket key with no user and no limit. It now
 * runs `veil-send-probe`'s own code: a signed-in user from `context`, one Jira read of the ticket as that user, and the same
 * per-site MCP_SENDS_PER_HOUR places (shared with MCP sends), then `probe.send` through the resolver table.
 * VERIFY IN FORGE (U-09): a Rovo action function gets `(payload, context)` with the invoking user's `accountId` in `context`
 * (rovo-action docs read 2026-12-19). If it is not there, every ask is refused, which is the safe failure.
 */
export async function askProbeAction(deps: Deps, payload: AskProbePayload, context?: McpContext): Promise<{ probeId: string }> {
  const { partner, scope, text } = payload;
  if (!isOrg(partner) || !isScope(scope) || typeof text !== 'string') throw new Error('agent: bad inputs');
  // A question from `next-probe` is one of a pack's, and is sent as the schema that pack is written for. A model's draft is in no
  // pack, so its schema is the one the caller names (the same `schema` it gave `next-probe`).
  if (payload.schema !== undefined && typeof payload.schema !== 'string') throw new Error('agent: schema must be a schema id');
  const r = await mcpSendProbe(deps, { partner, scope, text, schema: payload.schema ?? schemaIdOfText(text) }, context);
  if (!r.ok) throw new Error(r.error);
  return { probeId: r.probeId };
}
