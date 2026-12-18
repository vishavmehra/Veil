// P2 Marketplace billing (docs/plans/p2-marketplace-billing.md). The policy is pure: a licence shape in, a yes or no out.
// What these tests pin: (1) every plausible shape of the platform's `license` is read the same way, (2) with the switch
// off nothing is ever locked, (3) with it on only an inactive licence locks, and (4) billing never reaches a protective
// resolver, whatever the switch says (plan §0, §2.4).
import { describe, expect, it } from 'vitest';
import { RESOLVER_NAMES } from '../../packages/core/src/api/resolvers';
import type { ResolverName } from '../../packages/core/src/api/resolvers';
import { LICENCE_GATING_ENABLED } from '../../packages/core/src/config';
import {
  FEATURE_TIER,
  LICENCE_REQUIRED,
  RESOLVER_FEATURE,
  UNKNOWN_LICENCE,
  allows,
  featureOfMessage,
  licenceFrom,
  licenceRequiredMessage,
  meetsTier,
} from '../../packages/core/src/licence/policy';
import type { Feature, Licence } from '../../packages/core/src/licence/policy';

const FEATURES = Object.keys(FEATURE_TIER) as Feature[];

const ACTIVE: Licence = { state: 'active', tier: 'standard' };
const ADVANCED: Licence = { state: 'active', tier: 'advanced' };
const INACTIVE: Licence = { state: 'inactive', tier: 'free' };

describe('the switch', () => {
  it('is off in this build, so a judge install behaves as it did before licensing existed', () => {
    expect(LICENCE_GATING_ENABLED).toBe(false);
  });
});

describe('licenceFrom: the platform shape', () => {
  it('reads the current flag `active`', () => {
    expect(licenceFrom({ active: true })).toEqual(ACTIVE);
    expect(licenceFrom({ active: false })).toEqual(INACTIVE);
  });

  it('reads the older flag `isActive` when `active` is missing', () => {
    expect(licenceFrom({ isActive: true })).toEqual(ACTIVE);
    expect(licenceFrom({ isActive: false })).toEqual(INACTIVE);
  });

  it('prefers `active` when both are present and disagree (the live payload carries both)', () => {
    expect(licenceFrom({ active: false, isActive: true })).toEqual(INACTIVE);
    expect(licenceFrom({ active: true, isActive: false })).toEqual(ACTIVE);
  });

  it('is unknown when there is no licence object: development, staging, unlisted and free apps', () => {
    for (const raw of [undefined, null, 'active', 1, true, [], [{ active: true }]]) {
      expect(licenceFrom(raw), String(raw)).toEqual(UNKNOWN_LICENCE);
    }
  });

  it('is unknown, not inactive, when the object has no usable flag', () => {
    for (const raw of [{}, { active: 'yes' }, { active: 1 }, { isActive: null }, { type: 'commercial' }]) {
      expect(licenceFrom(raw), JSON.stringify(raw)).toEqual(UNKNOWN_LICENCE);
    }
  });

  it('treats a trial as paid: it is active, with `isEvaluation` set', () => {
    expect(licenceFrom({ active: true, isEvaluation: true, trialEndDate: '2027-01-01T00:00:00Z' })).toEqual(ACTIVE);
  });

  it('takes the edition from capabilitySet, ignoring case and the "capability" prefix; no edition means standard', () => {
    for (const edition of ['capabilityAdvanced', 'capabilityadvanced', 'CAPABILITYADVANCED', ' Advanced ']) {
      expect(licenceFrom({ active: true, capabilitySet: edition }), edition).toEqual(ADVANCED);
    }
    for (const edition of ['capabilityStandard', 'capabilitystandard', 'Standard', '', null, undefined, 7, 'capabilityPremium']) {
      expect(licenceFrom({ active: true, capabilitySet: edition }), String(edition)).toEqual(ACTIVE);
    }
  });

  it('an inactive licence has no tier, whatever edition it names', () => {
    expect(licenceFrom({ active: false, capabilitySet: 'capabilityAdvanced' })).toEqual(INACTIVE);
  });

  it('never reads anything but the licence fields (a stray field cannot grant a plan)', () => {
    expect(licenceFrom({ tier: 'advanced', plan: 'advanced', edition: 'capabilityAdvanced' })).toEqual(UNKNOWN_LICENCE);
  });
});

describe('allows', () => {
  it('with the switch off, every feature is allowed in every licence state', () => {
    for (const feature of FEATURES) {
      for (const licence of [ACTIVE, ADVANCED, INACTIVE, UNKNOWN_LICENCE]) {
        expect(allows(feature, licence, false), `${feature} ${licence.state}`).toBe(true);
      }
    }
  });

  it('with the switch on, an inactive licence is locked out of every paid feature', () => {
    for (const feature of FEATURES) expect(allows(feature, INACTIVE, true), feature).toBe(false);
  });

  it('with the switch on, a missing licence stays unlocked (fail open: nothing to bill, nothing proves it unpaid)', () => {
    for (const feature of FEATURES) expect(allows(feature, UNKNOWN_LICENCE, true), feature).toBe(true);
  });

  it('with the switch on, an active licence is allowed at standard and at advanced', () => {
    for (const feature of FEATURES) {
      expect(allows(feature, ACTIVE, true), feature).toBe(true);
      expect(allows(feature, ADVANCED, true), feature).toBe(true);
    }
  });

  it('defaults to the config switch, which is off', () => {
    expect(allows('commitments', INACTIVE)).toBe(true);
    expect(allows('agentModel', INACTIVE)).toBe(true);
  });
});

describe('meetsTier', () => {
  it('orders free < standard < advanced', () => {
    expect(meetsTier('free', 'free')).toBe(true);
    expect(meetsTier('free', 'standard')).toBe(false);
    expect(meetsTier('free', 'advanced')).toBe(false);
    expect(meetsTier('standard', 'standard')).toBe(true);
    expect(meetsTier('standard', 'advanced')).toBe(false);
    expect(meetsTier('advanced', 'free')).toBe(true);
    expect(meetsTier('advanced', 'standard')).toBe(true);
    expect(meetsTier('advanced', 'advanced')).toBe(true);
  });
});

describe('the feature table (plan §2.3)', () => {
  it('has the two features of the plan, both at standard today (one paid plan until editions are sold)', () => {
    expect(FEATURE_TIER).toEqual({ agentModel: 'standard', commitments: 'standard' });
  });

  it('is frozen, so it cannot change at run time', () => {
    expect(Object.isFrozen(FEATURE_TIER)).toBe(true);
    expect(Object.isFrozen(RESOLVER_FEATURE)).toBe(true);
    expect(Object.isFrozen(UNKNOWN_LICENCE)).toBe(true);
  });

  it('maps exactly the five schedule resolvers to commitments', () => {
    const mapped = Object.entries(RESOLVER_FEATURE).sort(([a], [b]) => a.localeCompare(b));
    expect(mapped).toEqual([
      ['schedule.commit', 'commitments'],
      ['schedule.refresh', 'commitments'],
      ['schedule.request', 'commitments'],
      ['schedule.snapshot', 'commitments'],
      ['schedule.submit', 'commitments'],
    ]);
  });

  it('names only real resolvers', () => {
    const names = new Set<string>(RESOLVER_NAMES);
    for (const name of Object.keys(RESOLVER_FEATURE)) expect(names.has(name), name).toBe(true);
  });

  it('never gates protection or audit: gate, ledger, log, inspector, probe, answers and partner resolvers (plan §2.4)', () => {
    const protective = /^(gate|ledger|log|inspector|probe|answers|partner)\./;
    for (const name of RESOLVER_NAMES as readonly ResolverName[]) {
      if (protective.test(name)) expect(RESOLVER_FEATURE[name], name).toBeUndefined();
    }
  });
});

describe('the refusal message', () => {
  it('carries the feature after a fixed prefix, and reads back', () => {
    for (const feature of FEATURES) {
      const message = licenceRequiredMessage(feature);
      expect(message.startsWith(LICENCE_REQUIRED)).toBe(true);
      expect(featureOfMessage(message)).toBe(feature);
    }
  });

  it('is recognised inside the longer text a bridge may wrap it in', () => {
    expect(featureOfMessage(`Error: ${licenceRequiredMessage('commitments')} (resolver failed)`)).toBe('commitments');
  });

  it('does not match other errors', () => {
    for (const text of ['', 'scope: this panel is open on a different ticket', `${LICENCE_REQUIRED}: nonsense`, 'licence']) {
      expect(featureOfMessage(text), text).toBeUndefined();
    }
  });

  it('says nothing about the licence itself: no plan, no entitlement, no date', () => {
    expect(licenceRequiredMessage('commitments')).toBe('licence-required: commitments');
  });
});
