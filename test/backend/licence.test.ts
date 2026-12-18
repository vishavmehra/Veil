// P2 Marketplace billing, backend half, with the switch as it ships (off). docs/plans/p2-marketplace-billing.md §3, §5.
// What this file pins: the adapter reads the licence from the platform context only; with the switch off a call behaves
// as it did before licensing existed whatever the licence says (a judge install, an expired licence, no licence); and the
// switch and the manifest cannot be left half-moved. The same behaviour with the switch on is `licence.gating-on.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LICENCE_GATING_ENABLED, RESOLVER_NAMES, type ResolverName } from '@veil/core';
import { callResolver } from '../../src/resolvers';
import {
  agentModelAllowed,
  assertResolverLicensed,
  readLicence,
} from '../../src/store/licence';
import { call, makeSite, pair } from './harness';

const INACTIVE = { license: { active: false } };
const ACTIVE = { license: { active: true } };
const ADVANCED = { license: { active: true, capabilitySet: 'capabilityAdvanced' } };
// The paid schedule resolvers (plan §2.2): every `schedule.*` resolver except `schedule.exportDate`, which exports a date this
// site already received and verified. Receiving and verifying a bound is free in the plan, like transcript export.
const FREE_SCHEDULE: readonly string[] = ['schedule.exportDate'];
const SCHEDULE = RESOLVER_NAMES.filter((n) => n.startsWith('schedule.') && !FREE_SCHEDULE.includes(n));

describe('the switch and the manifest move together (plan §7)', () => {
  it('licensing is enabled in the manifest exactly when the switch is on', () => {
    const manifest = readFileSync('manifest.yml', 'utf8');
    const enabled = /^ {2}licensing:\s*\n {4}enabled:\s*true\b/m.test(manifest);
    // Switch on without the key: no licence would ever be reported. Key without the switch: the key alone stops a judge
    // installing from an install link before the listing exists (Forge docs, read 2026-12-18; see the manifest comment),
    // and buys nothing while the switch is off.
    expect(enabled).toBe(LICENCE_GATING_ENABLED);
  });
});

describe('readLicence', () => {
  it('reads ctx.license, the platform value, and nothing else', () => {
    expect(readLicence({})).toEqual({ state: 'unknown', tier: 'free' });
    expect(readLicence({ license: undefined })).toEqual({ state: 'unknown', tier: 'free' });
    expect(readLicence(INACTIVE)).toEqual({ state: 'inactive', tier: 'free' });
    expect(readLicence(ACTIVE)).toEqual({ state: 'active', tier: 'standard' });
    expect(readLicence(ADVANCED)).toEqual({ state: 'active', tier: 'advanced' });
    // The frame's extension and the account are not licence evidence.
    expect(readLicence({ accountId: 'a', extension: { license: { active: true } } })).toEqual({
      state: 'unknown',
      tier: 'free',
    });
  });
});

describe('assertResolverLicensed: the guard in callResolver', () => {
  it('with the switch off it never refuses, whatever the licence', () => {
    for (const name of RESOLVER_NAMES) {
      for (const ctx of [{}, INACTIVE, ACTIVE, ADVANCED]) {
        expect(() => { assertResolverLicensed(name, ctx, false); }, name).not.toThrow();
      }
    }
  });

  it('with the switch on it refuses only the schedule resolvers, and only on an inactive licence', () => {
    for (const name of RESOLVER_NAMES) {
      const inactive = () => { assertResolverLicensed(name, INACTIVE, true); };
      if (SCHEDULE.includes(name)) expect(inactive, name).toThrow('licence-required: commitments');
      else expect(inactive, name).not.toThrow();
      for (const ctx of [{}, ACTIVE, ADVANCED]) expect(() => { assertResolverLicensed(name, ctx, true); }, name).not.toThrow();
    }
  });

  it('the refusal names the feature and nothing of the licence', () => {
    const message = (() => {
      try {
        assertResolverLicensed('schedule.submit', { license: { active: false, ccpEntitlementId: 'secret-entitlement' } }, true);
      } catch (e) {
        return e instanceof Error ? e.message : '';
      }
      return '';
    })();
    expect(message).toBe('licence-required: commitments');
  });
});

describe('agentModelAllowed', () => {
  it('follows the same table: only an inactive licence with the switch on locks the model step', () => {
    for (const ctx of [{}, INACTIVE, ACTIVE, ADVANCED]) expect(agentModelAllowed(ctx, false)).toBe(true);
    expect(agentModelAllowed(INACTIVE, true)).toBe(false);
    for (const ctx of [{}, ACTIVE, ADVANCED]) expect(agentModelAllowed(ctx, true)).toBe(true);
  });
});

describe('through callResolver with the switch off (the build as shipped)', () => {
  it('an inactive licence changes nothing: the customer can still ask for a date, the supplier can still prepare one', async () => {
    expect(LICENCE_GATING_ENABLED).toBe(false);
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup } = await pair(sup, cust);
    sup.platform.jira.issues.set('SUP-1', {
      key: 'SUP-1',
      summary: 's',
      resolved: false,
      remainingSeconds: 2 * 8 * 3600,
      blockedBy: [],
      blocks: [],
    });
    for (const ctx of [{}, INACTIVE, ACTIVE]) {
      const asked = await callResolver(
        cust.deps,
        'schedule.request',
        { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-1' },
        ctx,
      );
      expect(asked).toEqual({ ok: true });
    }
    const snapshot = await callResolver(sup.deps, 'schedule.snapshot', { milestone: 'SUP-1' }, INACTIVE);
    expect(snapshot.snapshotId).toMatch(/\S/);
  });

  it('a licence in the request payload is not read: only the platform context is', async () => {
    const sup = makeSite('sup');
    const cust = makeSite('cust');
    const { orgA: orgSup } = await pair(sup, cust);
    const spoof = { partner: orgSup, issueKey: 'CUST-7', milestoneRef: 'SUP-1', license: { active: false } };
    await expect(callResolver(cust.deps, 'schedule.request', spoof as never, {})).resolves.toEqual({ ok: true });
  });

  it('every resolver still resolves its own errors, not a licence error, for an inactive licence', async () => {
    const cust = makeSite('cust');
    for (const name of RESOLVER_NAMES as readonly ResolverName[]) {
      const outcome = await callResolver(cust.deps, name, {} as never, INACTIVE).then(
        () => 'ok',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      );
      expect(outcome, name).not.toMatch(/licence-required/);
    }
  });

  it('the harness handlers are the ones callResolver reaches (the guard is the only thing added in front)', async () => {
    const cust = makeSite('cust');
    const direct = await call(cust, 'partner.list', {});
    const guarded = await callResolver(cust.deps, 'partner.list', {}, INACTIVE);
    expect(guarded).toEqual(direct);
  });
});
