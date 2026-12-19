// Forge entry point: the handlers `manifest.yml` names (`handler: index.<export>`). Nothing else lives here; each
// export builds the production dependencies and hands over to code that tests exercise with fakes.
import Resolver from '@forge/resolver';
import { RESOLVER_NAMES, type ResolverName } from '@veil/core';
import {
  askProbeAction,
  nextProbeAction,
  type AskProbePayload,
  type NextProbePayload,
} from './agent/actions';
import {
  mcpDraftProbeCheck,
  mcpListAnswers,
  mcpSendProbe,
  mcpVerifiedDates,
  type McpContext,
  type McpPayload,
} from './agent/mcp-tools';
import { onGraphConnectionChange } from './graph/connection';
import { prodDeps } from './runtime';
import { callResolver } from './resolvers';
import { onHeartbeat } from './triggers/heartbeat';
import { onIssueEvent, type IssueEvent } from './triggers/issueEvents';
import type { InboundRequest } from './webtrigger/inbound';
import { handleInboundGuarded } from './webtrigger/guard';

const resolver = new Resolver();
for (const name of RESOLVER_NAMES) {
  resolver.define(name, ({ payload, context }) => {
    const accountId: unknown = context['accountId'];
    // The wire has already been through JSON; each handler validates what it reads (the table's types are the contract).
    return callResolver(prodDeps(), name as ResolverName, payload as never, {
      accountId: typeof accountId === 'string' ? accountId : undefined,
      extension: context['extension'], // which issue or request a panel is open on (SEC-04); read in resolvers/frame.ts
      license: context['license'], // the platform's licence for this install (P2 billing); read in store/licence.ts
    });
  });
}

/** `function` module `resolver-fn`: every UI-to-backend call. */
export const resolverHandler = resolver.getDefinitions();

/** `webtrigger` module `veil-inbound`: the one door for partner sites (probe lifetime and rate limits, then `handleInbound`). */
export const inboundHandler = (request: InboundRequest) => handleInboundGuarded(prodDeps(), request);

/** `trigger` module: Jira issue created and updated events. */
export const issueEventsHandler = (event: IssueEvent) => onIssueEvent(prodDeps(), event);

/** `scheduledTrigger` module: hourly. */
export const heartbeatHandler = () => onHeartbeat(prodDeps());

/** `action` modules for the Rovo agent. */
export const nextProbeActionHandler = (payload: NextProbePayload) => nextProbeAction(prodDeps(), payload);
// Live check 3: the ask action reads the invoking user from `context`, like the MCP tools below (VERIFY IN FORGE, U-09).
export const askProbeActionHandler = (payload: AskProbePayload, context: McpContext) =>
  askProbeAction(prodDeps(), payload, context);

/**
 * Partner query tools (P1 item 9): `action` modules an outside agent reaches through a `rovo:mcp` module. Written and
 * tested, and wired in `manifest.yml` as the `rovo:mcp` module (owner approved 2026-12-18; docs/plans/agent-notes/p1-rovo-mcp.md).
 * VERIFY IN FORGE (U-09): an action function receives `(payload, context)`, with the signed-in user in `context`.
 */
export const mcpDraftProbeCheckHandler = (payload: McpPayload) => mcpDraftProbeCheck(payload);
export const mcpSendProbeHandler = (payload: McpPayload, context: McpContext) =>
  mcpSendProbe(prodDeps(), payload, context);
export const mcpListAnswersHandler = (payload: McpPayload, context: McpContext) =>
  mcpListAnswers(prodDeps(), payload, context);
export const mcpVerifiedDatesHandler = (payload: McpPayload, context: McpContext) =>
  mcpVerifiedDates(prodDeps(), payload, context);
/** `graph:connector` module `veil-graph`: an administrator connected, updated or removed the connection (P1 item 5). */
export const graphConnectionHandler = (request: unknown) => onGraphConnectionChange(prodDeps(), request);
