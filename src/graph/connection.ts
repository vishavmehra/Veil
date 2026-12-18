// The Teamwork Graph connection (roadmap P1 item 5). An organisation administrator creates it in Atlassian
// Administration -> Connected apps -> Connections -> Connect; Atlassian then calls the `onConnectionChange` handler with
// the connection's id, and `graph.setObjects` needs that id. So this handler is also the opt-in: until an administrator
// connects, nothing is written to the graph (`publish.ts`).
//
// Veil's connector has no form, so a request carries no configuration and none is stored.
// ponytail: one connection is remembered, the latest. Several connections on one site would each need an object per id.
import type { Deps } from '../deps';
import { K } from '../state/keys';

export interface GraphConnection {
  v: 1;
  connectionId: string;
  at: string;
}

export interface ConnectionReply {
  success: boolean;
  message?: string;
}

const ACTIONS = ['CREATED', 'UPDATED', 'DELETED'] as const;
const ID_RE = /^[A-Za-z0-9._:-]{1,200}$/; // the docs give no format; this keeps a key-safe id and nothing else

export const getGraphConnection = (deps: Deps): Promise<GraphConnection | undefined> =>
  deps.store.get<GraphConnection>(K.graphConnection);

/**
 * `graph:connector` `datasource.onConnectionChange`. Forge passes `{ action, name, connectionId, configProperties? }` as the
 * first argument. VERIFY IN FORGE: the reply Atlassian accepts. The reference says "return a success response"; the
 * connector skill returns `{ success: true }`. Source: developer.atlassian.com/platform/forge/manifest-reference/modules/
 * teamwork-graph-connector/.
 */
export async function onGraphConnectionChange(deps: Deps, request: unknown): Promise<ConnectionReply> {
  const r = typeof request === 'object' && request !== null ? (request as Record<string, unknown>) : {};
  const { action, connectionId } = r;
  if (!ACTIONS.some((a) => a === action) || typeof connectionId !== 'string' || !ID_RE.test(connectionId)) {
    deps.log('graph.connection_refused');
    return { success: false, message: 'graph: not a connection change' };
  }
  if (action === 'DELETED') {
    // Atlassian removes the connection's graph data itself; only the id kept here goes. Another connection stays.
    if ((await getGraphConnection(deps))?.connectionId === connectionId)
      await deps.store.delete(K.graphConnection);
  } else {
    await deps.store.set(K.graphConnection, {
      v: 1,
      connectionId,
      at: new Date(deps.now()).toISOString(),
    } satisfies GraphConnection);
  }
  deps.log('graph.connection', { action: String(action) });
  return { success: true };
}
