// Rovo agent actions (manifest `action` modules). They are thin: each calls the same resolver code the panel uses,
// so a probe the agent asks goes through the normal gate on the other side (D-21). Neither action reads a file.
import { isOrg, isScope } from '../state/keys';
import type { Deps } from '../deps';
import { probeSend } from '../resolvers/gate';
import { agentNext } from '../resolvers/agent';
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

export async function askProbeAction(deps: Deps, payload: AskProbePayload): Promise<{ probeId: string }> {
  const { partner, scope, text } = payload;
  if (!isOrg(partner) || !isScope(scope) || typeof text !== 'string') throw new Error('agent: bad inputs');
  // A question from `next-probe` is one of a pack's, and is sent as the schema that pack is written for. A model's draft is in no
  // pack, so its schema is the one the caller names (the same `schema` it gave `next-probe`).
  if (payload.schema !== undefined && typeof payload.schema !== 'string') throw new Error('agent: schema must be a schema id');
  return probeSend(deps, { partner, scope, text, schemaId: payload.schema ?? schemaIdOfText(text) });
}
