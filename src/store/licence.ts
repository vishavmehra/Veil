// The one backend door to the platform's licence (P2 Marketplace billing; docs/plans/p2-marketplace-billing.md §5).
// Where the licence comes from: `context.license` of the Forge call, copied into `CallContext.license` by src/index.ts.
// It is the platform's value, never a request payload field: a payload is whatever the browser sends. Everything that
// decides what a licence means is the pure policy in packages/core; this file only reads the context and applies it.
//
// What the Forge docs say (read 2026-12-18; "Forge resolver" reference and "Listing Forge apps on the Atlassian Marketplace"):
// the resolver context has `license?: LicenseDetails` with `active?`, `billingPeriod?`, `ccpEntitlementId?`, `ccpEntitlementSlug?`,
// `isEvaluation?`, `subscriptionEndDate?`, `supportEntitlementNumber?`, `trialEndDate?` and `type?`. It is present only for paid
// apps in the production environment, and `undefined` for free apps, apps not listed on the Marketplace, and development,
// staging and custom environments. That is why a missing licence is unlocked and not unpaid. The page also says Forge treats
// existing installs as unlicensed until a site admin subscribes: the one real route to `active: false`.
// `isActive` and `capabilitySet` are NOT in the documented context type (`capabilitySet` is a field of the License REST API
// record and of `forge install --license standard|advanced`), so they are read if present and never required.
// VERIFY IN FORGE (P2 billing; U-21): none of this has been seen on a real site. Check with `forge install --environment
// development --license inactive` (and `active`, `trial`, `standard`, `advanced`) once the owner turns licensing on.
// VERIFY IN FORGE (P2 billing): that a trial arrives as `active: true` (the type declares `isEvaluation`). If it does not, a trial
// site is `inactive` and loses the paid features for the trial's length; nothing else changes.
// VERIFY IN FORGE (P2 billing): that an error thrown in a resolver reaches `invoke`'s rejection with its message intact, which
// the browser uses to show the same notice the backend's refusal implies (the browser also decides from its own context).
import {
  LICENCE_GATING_ENABLED,
  RESOLVER_FEATURE,
  allows,
  licenceFrom,
  licenceRequiredMessage,
  type Feature,
  type Licence,
  type ResolverName,
} from '@veil/core';
import type { CallContext } from '../deps';

/** The caller's licence as the platform reported it. `unknown` when the call carried none. */
export const readLicence = (ctx: CallContext): Licence => licenceFrom(ctx.license);

/** Whether `feature` may run for this call. With the switch off (the default), always. */
export const featureAllowed = (
  feature: Feature,
  ctx: CallContext,
  gatingOn: boolean = LICENCE_GATING_ENABLED,
): boolean => allows(feature, readLicence(ctx), gatingOn);

/** The model step of `agent.next`. Locked, the deterministic planner still answers. */
export const agentModelAllowed = (ctx: CallContext, gatingOn: boolean = LICENCE_GATING_ENABLED): boolean =>
  featureAllowed('agentModel', ctx, gatingOn);

/**
 * The guard `callResolver` runs first: refuses a resolver that serves a paid feature when the licence does not allow it.
 * Protective resolvers have no feature (RESOLVER_FEATURE, tested), so the gate, ledger, log and Inspector never reach here.
 * The refusal names the feature and nothing about the licence.
 */
export function assertResolverLicensed(
  name: ResolverName,
  ctx: CallContext,
  gatingOn: boolean = LICENCE_GATING_ENABLED,
): void {
  const feature = RESOLVER_FEATURE[name];
  if (feature !== undefined && !featureAllowed(feature, ctx, gatingOn)) throw new Error(licenceRequiredMessage(feature));
}
