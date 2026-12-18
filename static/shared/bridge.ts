// The only door from the browser to the Forge backend (technical-doc §4.1). `invoke` is typed by the resolver table in
// packages/core/src/api/resolvers.ts: a name outside that table, or a request of the wrong shape, does not compile.
// No request type in the table carries file bytes or a record (I-1); this file adds nothing to it.
import { invoke, view } from '@forge/bridge';
import { FRAME_CONTEXT_ATTEMPTS, FRAME_CONTEXT_RETRY_MS } from '@veil/core';
import type { ResolverName, ResolverRequest, ResolverResponse } from '@veil/core';

/** The typed call every screen and the engine use. Injected into the engine so tests can swap it. */
export type Invoke = <N extends ResolverName>(name: N, request: ResolverRequest<N>) => Promise<ResolverResponse<N>>;

export const forgeInvoke: Invoke = async (name, request) => {
  const response: unknown = await invoke(name, request as Record<string, unknown>);
  return response as ResolverResponse<typeof name>;
};

/** The key of the issue or request this frame is open on, or undefined when the context does not carry one. */
export interface FrameContext {
  key: string | undefined;
  siteUrl: string | undefined;
}

type Loose = Readonly<Record<string, unknown>> | undefined;

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/**
 * VERIFY IN FORGE (U-04): the Forge manifest reference names `extension.request.key` for the portal request panels; the
 * issue panel's `extension.issue.key` is the usual field. On a live portal request a key was found on two loads of three
 * (2026-12-18); which candidate matched was not recorded. Candidates are tried in order; if none matches, the screens ask
 * the user to type the key.
 */
export function keyFromExtension(extension: Loose): string | undefined {
  if (extension === undefined) return undefined;
  const issue = extension.issue as Loose;
  const request = extension.request as Loose;
  return str(issue?.key) ?? str(request?.key) ?? str(request?.id) ?? str(extension.issueKey) ?? str(extension.requestKey);
}

/**
 * The frame's context. The portal request detail panel documents its key as `extension.request.key` (Forge manifest
 * reference, checked 2026-12-18), which `keyFromExtension` already reads. A live load of a portal request still came back
 * without one (1 in 3), then fixed itself on reload: the bridge answered, or was not yet up, before the key was in the
 * context. So a read that fails or carries no key is repeated, briefly, before the screens ask a person to type it. Outside
 * Forge (local preview) every read fails and the screens ask after the last one.
 */
export async function readFrameContext(): Promise<FrameContext> {
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt >= FRAME_CONTEXT_ATTEMPTS;
    try {
      const ctx = await view.getContext();
      const key = keyFromExtension(ctx.extension);
      if (key !== undefined || last) return { key, siteUrl: ctx.siteUrl };
    } catch {
      if (last) return { key: undefined, siteUrl: undefined };
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, FRAME_CONTEXT_RETRY_MS); });
  }
}

/** Use the product's own theme tokens inside the frame. VERIFY IN FORGE: `view.theme.enable()` in each module. */
export async function enableTheme(): Promise<void> {
  try {
    await view.theme.enable();
  } catch {
    /* not in Forge: the CSS falls back to its own colours */
  }
}

export { RELATIONSHIP_SCOPE, ticketScope } from './scope';
