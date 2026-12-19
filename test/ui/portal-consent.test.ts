// Live check 3 (2026-12-19), N5. The customer had to press "Allow questions under this policy" again in every session: the
// consent lived in a React state that a reload clears. No document makes per-session consent a rule (design-doc §6 A2:
// accepting "stores policy and budget for this ticket"), so this browser now remembers, per ticket, the exact policy the
// person allowed questions under. It stands only while the gate holds that same policy for the ticket: a policy changed
// since (from the Policy tab, another browser) needs a new press. Nothing about the file is stored (I-1).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyView } from '@veil/core';
import { consentHolds, hasConsent, rememberConsent } from '../../static/shared/store';

const SCOPE = 'ticket:SUPP-1';
const HELD: PolicyView = { saved: true, schemaId: 'har/1', budgetBits: 16, labelOverrides: { 'header.x-id': 'secret', 'query.a': 'public' } };

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('consent to a ticket\'s policy, remembered in this browser (live check 3, N5)', () => {
  it('none before the person allows questions', () => {
    expect(hasConsent(SCOPE)).toBe(false);
    expect(consentHolds(SCOPE, HELD)).toBe(false);
  });

  it('holds after a reload for the same ticket and the same stored policy, whatever the order of the labels', () => {
    rememberConsent(SCOPE, HELD);
    expect(hasConsent(SCOPE)).toBe(true);
    const reordered: PolicyView = { ...HELD, labelOverrides: { 'query.a': 'public', 'header.x-id': 'secret' } };
    expect(consentHolds(SCOPE, reordered)).toBe(true);
  });

  it('does not hold for another ticket, a changed policy, or no stored policy', () => {
    rememberConsent(SCOPE, HELD);
    expect(consentHolds('ticket:SUPP-2', HELD)).toBe(false);
    expect(consentHolds(SCOPE, { ...HELD, budgetBits: 32 })).toBe(false);
    expect(consentHolds(SCOPE, { ...HELD, schemaId: 'zendesk-tickets/1' })).toBe(false);
    expect(consentHolds(SCOPE, { ...HELD, labelOverrides: { 'header.x-id': 'public' } })).toBe(false);
    expect(consentHolds(SCOPE, { ...HELD, saved: false })).toBe(false);
  });

  it('with no localStorage (blocked in the frame), nothing is remembered and nothing breaks', () => {
    vi.stubGlobal('window', {});
    rememberConsent(SCOPE, HELD);
    expect(hasConsent(SCOPE)).toBe(false);
    expect(consentHolds(SCOPE, HELD)).toBe(false);
  });
});
