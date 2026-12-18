// P2 Marketplace billing, browser half, with the switch as it ships (off). docs/plans/p2-marketplace-billing.md §3, §5.
// The browser reads the licence only to avoid showing a button the backend would refuse; the backend decides. So with
// the switch off nothing may look different, and a missing licence (outside Forge, development, a judge install) must
// never lock a screen. The locked screen itself (switch on) is `licence.locked.test.ts`.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LICENCE_GATING_ENABLED, UNKNOWN_LICENCE } from '@veil/core';
import type { Licence } from '@veil/core';

const getContext = vi.hoisted(() => vi.fn());
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});

// Static markup runs no effects, so the licence the screen sees is supplied by a stand-in for the hook: an inactive one.
vi.mock('../../static/shared/licence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../static/shared/licence')>()),
  useLicence: (): Licence => ({ state: 'inactive', tier: 'free' }),
}));

const { isLocked, lockedFeatureOf, readLicence } = await import('../../static/shared/licence');
const { COPY } = await import('../../static/shared/copy');
const { ScheduleTab } = await import('../../static/veil/ScheduleTab');

const INACTIVE: Licence = { state: 'inactive', tier: 'free' };
const ACTIVE: Licence = { state: 'active', tier: 'standard' };

describe('readLicence: the licence from view.getContext()', () => {
  it('reads the flag and the edition', async () => {
    getContext.mockResolvedValueOnce({ license: { active: true } });
    expect(await readLicence()).toEqual(ACTIVE);
    getContext.mockResolvedValueOnce({ license: { active: true, capabilitySet: 'capabilityAdvanced' } });
    expect(await readLicence()).toEqual({ state: 'active', tier: 'advanced' });
    getContext.mockResolvedValueOnce({ license: { active: false } });
    expect(await readLicence()).toEqual(INACTIVE);
  });

  it('is unknown when the context has no licence: development, staging, unlisted and free apps', async () => {
    getContext.mockResolvedValueOnce({ extension: {} });
    expect(await readLicence()).toEqual(UNKNOWN_LICENCE);
    getContext.mockResolvedValueOnce(undefined);
    expect(await readLicence()).toEqual(UNKNOWN_LICENCE);
  });

  it('is unknown outside Forge, where there is no bridge to ask', async () => {
    getContext.mockRejectedValueOnce(new Error('not in Forge'));
    expect(await readLicence()).toEqual(UNKNOWN_LICENCE);
  });
});

describe('isLocked', () => {
  it('is never locked with the switch off, in any state', () => {
    for (const licence of [UNKNOWN_LICENCE, INACTIVE, ACTIVE]) {
      expect(isLocked('commitments', licence, false), licence.state).toBe(false);
      expect(isLocked('agentModel', licence, false), licence.state).toBe(false);
    }
  });

  it('with the switch on, locked only for an inactive licence', () => {
    expect(isLocked('commitments', INACTIVE, true)).toBe(true);
    expect(isLocked('commitments', UNKNOWN_LICENCE, true)).toBe(false);
    expect(isLocked('commitments', ACTIVE, true)).toBe(false);
  });

  it('defaults to the shipped switch, which is off', () => {
    expect(LICENCE_GATING_ENABLED).toBe(false);
    expect(isLocked('commitments', INACTIVE)).toBe(false);
  });
});

describe('lockedFeatureOf: the backend refusal, as the browser sees it', () => {
  it('names the feature of a licence refusal, wrapped or not', () => {
    expect(lockedFeatureOf(new Error('licence-required: commitments'))).toBe('commitments');
    expect(lockedFeatureOf(new Error('Error: licence-required: agentModel (resolver failed)'))).toBe('agentModel');
    expect(lockedFeatureOf('licence-required: commitments')).toBe('commitments');
  });

  it('is undefined for any other failure', () => {
    for (const e of [new Error('scope: this panel is open on a different ticket'), 'boom', undefined, null, 7, {}]) {
      expect(lockedFeatureOf(e)).toBeUndefined();
    }
  });
});

describe('the words (copy.ts)', () => {
  it('state the lock plainly, say what still works, and name no plan, price or entitlement', () => {
    expect(COPY['tx.plan.needed']).toBe('This feature needs a paid plan');
    expect(COPY['tx.plan.commitments']).toMatch(/verified dates/i);
    expect(COPY['tx.plan.commitments']).toMatch(/still|nothing else/i);
    for (const id of ['tx.plan.needed', 'tx.plan.commitments', 'tx.plan.choose'] as const) {
      expect(COPY[id], id).not.toMatch(/\$|USD|€|per month|entitlement|ccp|trial/i);
    }
  });
});

describe('the Verified dates screen with the switch off', () => {
  it('an inactive licence changes nothing: the ask and send cards are there, with no notice', () => {
    const html = renderToStaticMarkup(createElement(ScheduleTab));
    expect(html).toContain('Ask for a date');
    expect(html).toContain('Send a verified date');
    expect(html).not.toContain(COPY['tx.plan.needed']);
  });
});
