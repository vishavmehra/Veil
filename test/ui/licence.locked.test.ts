// P2 Marketplace billing, browser half, with the switch ON (mocked: the shipped value is off) and the licence supplied by
// a stand-in for the hook, since static markup runs no effects. The locked screen says one plain thing, keeps what is free
// (received dates, the explanation of what dates mean), and hides only what the backend would refuse.
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Licence } from '@veil/core';

vi.mock('@veil/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@veil/core')>()),
  LICENCE_GATING_ENABLED: true,
}));
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: { getContext: vi.fn() } }));
vi.mock('@atlaskit/button/default/button', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('button', null, p.children) };
});
vi.mock('@atlaskit/lozenge', async () => {
  const { createElement: h } = await import('react');
  return { default: (p: { children?: ReactNode }) => h('span', null, p.children) };
});
const current: { licence: Licence } = { licence: { state: 'inactive', tier: 'free' } };
vi.mock('../../static/shared/licence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../static/shared/licence')>()),
  useLicence: () => current.licence,
}));

const { LICENCE_GATING_ENABLED } = await import('@veil/core');
const { COPY } = await import('../../static/shared/copy');
const { ScheduleTab } = await import('../../static/veil/ScheduleTab');

const draw = (licence: Licence): string => {
  current.licence = licence;
  return renderToStaticMarkup(createElement(ScheduleTab));
};

describe('the mock took effect', () => {
  it('the switch is on in this file', () => {
    expect(LICENCE_GATING_ENABLED).toBe(true);
  });
});

describe('Verified dates, inactive licence', () => {
  const html = draw({ state: 'inactive', tier: 'free' });

  it('says "This feature needs a paid plan", with what is still available', () => {
    expect(html).toContain(COPY['tx.plan.needed']);
    expect(html).toContain(COPY['tx.plan.commitments']);
    expect(html).toContain(COPY['tx.plan.choose']);
  });

  it('hides what the backend would refuse: asking for a date, sending one, the staffing preview', () => {
    expect(html).not.toContain('Ask for a date');
    expect(html).not.toContain('Send a verified date');
    expect(html).not.toContain(COPY['tx.staff.title']);
  });

  it('keeps what is free: the partner picker, dates already received, and what a verified date means', () => {
    expect(html).toContain(COPY['tx.bound.partner']);
    expect(html).toContain(COPY['tx.bound.received.title']);
    expect(html).toContain(COPY['tx.bound.what.title']);
  });

  it('announces itself to a screen reader as a status, not as an error', () => {
    expect(html).toMatch(/role="status"/);
    expect(html).not.toMatch(/role="alert"/);
  });
});

describe('Verified dates, any other licence', () => {
  it.each([
    ['active', { state: 'active', tier: 'standard' } as Licence],
    ['advanced', { state: 'active', tier: 'advanced' } as Licence],
    ['none reported', { state: 'unknown', tier: 'free' } as Licence],
  ])('%s: no notice, and the ask and send cards are there', (_label, licence) => {
    const html = draw(licence);
    expect(html).not.toContain(COPY['tx.plan.needed']);
    expect(html).toContain('Ask for a date');
    expect(html).toContain('Send a verified date');
  });
});
