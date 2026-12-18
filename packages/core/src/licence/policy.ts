// Licence-aware feature gating (P2 Marketplace billing; docs/plans/p2-marketplace-billing.md). Pure: a licence shape in,
// a yes or no out. It knows nothing of Forge. The two adapters that read the platform's `license` (src/store/licence.ts
// for the backend, static/shared/licence.ts for the browser) hand the raw object to `licenceFrom` and ask `allows`.
//
// The rule that shapes everything here: billing never weakens protection and never breaks an install with no licence.
// So (1) no protective resolver has a feature, (2) the switch `LICENCE_GATING_ENABLED` is off by default and then every
// feature is allowed, and (3) a missing licence object stays unlocked (development, staging, unlisted and free apps get
// no `license` from the platform, so there is nothing to bill and nothing that proves the site unpaid).
import type { ResolverName } from '../api/resolvers';
import { LICENCE_GATING_ENABLED } from '../config';

/** `unknown`: the platform sent no usable licence object. */
export type LicenceState = 'active' | 'inactive' | 'unknown';

/** Atlassian app editions (`capabilitySet`) give two paid steps. A licence with no edition is `standard`. */
export type Tier = 'free' | 'standard' | 'advanced';

/** The paid features. Everything not listed here (the gate, ledger, log, Inspector, pairing, ...) is free in every state. */
export type Feature = 'agentModel' | 'commitments';

export interface Licence {
  state: LicenceState;
  /** `free` unless the licence is active. */
  tier: Tier;
}

export const UNKNOWN_LICENCE: Licence = Object.freeze({ state: 'unknown', tier: 'free' });

/**
 * The lowest tier that gets each feature. Both are `standard` today: one paid plan. Editions need the owner to configure
 * them on the Marketplace listing, and a customer on a one-plan listing has no `capabilitySet`, so requiring `advanced`
 * would lock out people who paid. Moving a feature up is a one-word edit here and one row in the test (plan §2.3).
 */
export const FEATURE_TIER: Readonly<Record<Feature, Tier>> = Object.freeze({
  agentModel: 'standard',
  commitments: 'standard',
});

/**
 * The resolvers that serve a paid feature, checked once in `callResolver`. `agent.next` is not here: it keeps answering
 * with the deterministic planner when `agentModel` is locked, so only its model step is conditional (src/resolvers/agent.ts).
 * Never add a `gate.*`, `ledger.*`, `log.*`, `inspector.*`, `probe.*`, `answers.*` or `partner.*` name: test/core/licence.policy.test.ts fails.
 */
export const RESOLVER_FEATURE: Readonly<Partial<Record<ResolverName, Feature>>> = Object.freeze({
  'schedule.request': 'commitments',
  'schedule.snapshot': 'commitments',
  'schedule.commit': 'commitments',
  'schedule.refresh': 'commitments',
  'schedule.submit': 'commitments',
});

const TIER_RANK: Readonly<Record<Tier, number>> = { free: 0, standard: 1, advanced: 2 };

export const meetsTier = (have: Tier, need: Tier): boolean => TIER_RANK[have] >= TIER_RANK[need];

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

// `capabilitySet` is written `capabilityAdvanced`, `capabilityadvanced` and `Advanced` on different Atlassian pages, so
// compare without case and without the prefix. Anything else, and absence, is the standard edition.
const tierOf = (edition: unknown): Tier =>
  typeof edition === 'string' && edition.trim().toLowerCase().replace(/^capability/, '') === 'advanced'
    ? 'advanced'
    : 'standard';

/**
 * The licence from the platform's `license` object (`context.license` in a resolver, `view.getContext().license` in the
 * browser). `active` is the current flag and wins; `isActive` is the older name, still seen in live payloads. An object
 * with neither, or no object, is `unknown`. Only these fields are read: a stray `tier` or `plan` grants nothing.
 */
export function licenceFrom(raw: unknown): Licence {
  const l = asRecord(raw);
  if (l === undefined) return UNKNOWN_LICENCE;
  const flag = typeof l['active'] === 'boolean' ? l['active'] : l['isActive'];
  if (typeof flag !== 'boolean') return UNKNOWN_LICENCE;
  return flag ? { state: 'active', tier: tierOf(l['capabilitySet']) } : { state: 'inactive', tier: 'free' };
}

/**
 * Whether `feature` may run. With the switch off, always. With it on, an inactive licence is locked out, a missing one is
 * not (fail open, plan §3), and an active one needs at least the feature's tier.
 */
export function allows(feature: Feature, licence: Licence, gatingOn: boolean = LICENCE_GATING_ENABLED): boolean {
  if (!gatingOn || licence.state === 'unknown') return true;
  return meetsTier(licence.tier, FEATURE_TIER[feature]);
}

/** The prefix every refusal starts with, so the browser can recognise it inside a wrapped error. */
export const LICENCE_REQUIRED = 'licence-required';

/** The error text for a locked feature. Names the feature and nothing about the licence (no plan, entitlement or date). */
export const licenceRequiredMessage = (feature: Feature): string => `${LICENCE_REQUIRED}: ${feature}`;

/** The feature named by a refusal, or undefined if `message` is any other error. */
export function featureOfMessage(message: string): Feature | undefined {
  const named = new RegExp(`${LICENCE_REQUIRED}: (\\w+)`).exec(message)?.[1];
  return named !== undefined && Object.hasOwn(FEATURE_TIER, named) ? (named as Feature) : undefined;
}
