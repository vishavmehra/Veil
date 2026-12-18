// P2 Marketplace billing: every licence state the Forge documentation lists, as the platform would send it, run through both
// readers (the backend's `context.license` and the browser's `view.getContext().license`) with the switch off and on.
// Sources, read 2026-12-18 (developer.atlassian.com): "Forge resolver" and "view" bridge reference (the `license` field and the
// `LicenseDetails` type), "Listing Forge apps on the Atlassian Marketplace" (`app.licensing.enabled`, `forge install --license`)
// and "License API" (the record fields, `capabilitySet`). What they say, and what each row below stands for:
//   - `license` is present only for paid apps in the production environment. It is `undefined` for free apps, apps not
//     listed on the Marketplace, and apps in development and staging (custom) environments. => the "no licence" rows.
//   - Forge considers existing installations unlicensed until the site admin subscribes. => the one "inactive" row that
//     a real customer can reach, and the only state that loses a feature.
// The product rule (plan §0): only an explicit `active: false` ever locks anything. Everything else, above all an install
// with no licence information (a development install, a judge installing an unlisted app), keeps every feature.
import { describe, expect, it, vi } from 'vitest';
import { RESOLVER_NAMES, allows, licenceFrom } from '@veil/core';
import type { Feature, Licence, ResolverName } from '@veil/core';
import type { CallContext } from '../../src/deps';
import { assertResolverLicensed, readLicence } from '../../src/store/licence';

const getContext = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext } }));
const ui = await import('../../static/shared/licence');

const FEATURES: readonly Feature[] = ['agentModel', 'commitments'];
const KEEPS_ALL: Licence['state'][] = ['active', 'unknown'];

// The documented `LicenseDetails` fields for a paid listed app in production (resolver and bridge references).
const PAID = {
  active: true,
  billingPeriod: 'MONTHLY',
  ccpEntitlementId: 'ent-abc123',
  ccpEntitlementSlug: 'veil-commercial',
  isEvaluation: false,
  subscriptionEndDate: '2027-01-01T00:00:00.000Z',
  supportEntitlementNumber: 'SEN-12345678',
  trialEndDate: null,
  type: 'commercial',
} as const;

interface State {
  name: string;
  license: unknown;
  want: Licence;
}

const STATES: readonly State[] = [
  // Production, paid and listed.
  { name: 'production, paid, active', license: PAID, want: { state: 'active', tier: 'standard' } },
  // VERIFY IN FORGE: a trial arrives as active with `isEvaluation` (the record declares both fields; behaviour not seen).
  {
    name: 'production, trial',
    license: { ...PAID, isEvaluation: true, trialEndDate: '2027-01-15T00:00:00.000Z', subscriptionEndDate: null },
    want: { state: 'active', tier: 'standard' },
  },
  // VERIFY IN FORGE: `capabilitySet` is in the License REST API record and `forge install --license advanced`; the resolver and
  // bridge `LicenseDetails` types do not list it. If the context lacks it, an Advanced site reads as standard: no feature is
  // assigned to advanced today, so nothing is lost.
  {
    name: 'production, paid, advanced edition',
    license: { ...PAID, capabilitySet: 'capabilityAdvanced' },
    want: { state: 'active', tier: 'advanced' },
  },
  { name: 'production, paid, standard edition', license: { ...PAID, capabilitySet: 'capabilityStandard' }, want: { state: 'active', tier: 'standard' } },
  // Production, lapsed, or an existing install after licensing was enabled and nobody has subscribed.
  { name: 'production, lapsed or not subscribed', license: { ...PAID, active: false }, want: { state: 'inactive', tier: 'free' } },
  {
    name: 'production, expired trial',
    license: { ...PAID, active: false, isEvaluation: true, trialEndDate: '2026-12-01T00:00:00.000Z' },
    want: { state: 'inactive', tier: 'free' },
  },
  // No licence object at all: the documented value for a free app, an app not listed on the Marketplace, and development,
  // staging and custom environments. These are the installs a judge, a developer and a clean-install test meet.
  { name: 'development install (license undefined)', license: undefined, want: { state: 'unknown', tier: 'free' } },
  { name: 'staging install (license undefined)', license: undefined, want: { state: 'unknown', tier: 'free' } },
  { name: 'production, app not listed, install link (license undefined)', license: undefined, want: { state: 'unknown', tier: 'free' } },
  { name: 'free app (license undefined)', license: undefined, want: { state: 'unknown', tier: 'free' } },
  { name: 'license null', license: null, want: { state: 'unknown', tier: 'free' } },
  // A licence object that says nothing usable is not evidence of non-payment.
  { name: 'empty licence object', license: {}, want: { state: 'unknown', tier: 'free' } },
  { name: 'licence object without the flag', license: { type: 'commercial', billingPeriod: 'ANNUAL' }, want: { state: 'unknown', tier: 'free' } },
  { name: 'licence flag of the wrong type', license: { active: 'false' }, want: { state: 'unknown', tier: 'free' } },
];

describe.each(STATES)('$name', ({ license, want }) => {
  const ctx: CallContext = { accountId: 'acct-1', extension: { type: 'jira:globalPage' }, license };

  it('reads as the documented state, from the backend context and from the browser context alike', async () => {
    expect(licenceFrom(license)).toEqual(want);
    expect(readLicence(ctx)).toEqual(want);
    getContext.mockResolvedValueOnce({ extension: { type: 'jira:globalPage' }, license });
    expect(await ui.readLicence()).toEqual(want);
  });

  it('with the switch off, every feature and every resolver is allowed whatever the platform says', () => {
    for (const feature of FEATURES) expect(allows(feature, want, false), feature).toBe(true);
    for (const name of RESOLVER_NAMES) expect(() => { assertResolverLicensed(name, ctx, false); }, name).not.toThrow();
    for (const feature of FEATURES) expect(ui.isLocked(feature, want, false), feature).toBe(false);
  });

  it('with the switch on, only an inactive licence loses the paid features, and only those', () => {
    const locked = want.state === 'inactive';
    for (const feature of FEATURES) {
      expect(allows(feature, want, true), feature).toBe(!locked);
      expect(ui.isLocked(feature, want, true), feature).toBe(locked);
    }
    const refused = RESOLVER_NAMES.filter((name: ResolverName) => {
      try {
        assertResolverLicensed(name, ctx, true);
        return false;
      } catch (e) {
        expect(e).toEqual(new Error('licence-required: commitments'));
        return true;
      }
    });
    expect([...refused].sort()).toEqual(locked ? ['schedule.commit', 'schedule.refresh', 'schedule.request', 'schedule.snapshot', 'schedule.submit'] : []);
  });
});

describe('the states that keep every feature with the switch on', () => {
  it('are exactly the active ones and the ones with no usable licence', () => {
    const keepers = STATES.filter((s) => KEEPS_ALL.includes(s.want.state));
    expect(keepers.length).toBeGreaterThan(0);
    for (const s of keepers) for (const feature of FEATURES) expect(allows(feature, s.want, true), `${s.name} / ${feature}`).toBe(true);
    // The two no-licence installs that matter for submission: development and an unlisted production install.
    const absent = STATES.filter((s) => s.license === undefined);
    expect(absent.map((s) => s.name)).toEqual(
      expect.arrayContaining(['development install (license undefined)', 'production, app not listed, install link (license undefined)']),
    );
    for (const s of absent) expect(s.want).toEqual({ state: 'unknown', tier: 'free' });
  });

  it('do not depend on what else the platform context carries', () => {
    const rich: CallContext = {
      accountId: 'acct-1',
      extension: { type: 'jira:globalPage', environmentType: 'PRODUCTION', installContext: 'ari:cloud:jira::site/x' },
      license: undefined,
    };
    for (const name of RESOLVER_NAMES) expect(() => { assertResolverLicensed(name, rich, true); }, name).not.toThrow();
  });
});
