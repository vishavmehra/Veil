// B-07: the Veil page shows the fingerprint the backend returns (`partner.list`), never one it works out from an id. And
// the policy form is filled from `gate.getPolicy`. Both reads go through the typed `Invoke`, so a fake backend stands in.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PartnerList, PolicyView } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { isIssueKey } from '../../static/shared/scope';
import { loadPartnerList, loadPolicy, partnerRows } from '../../static/shared/site-reads';

// An org id whose first 16 characters are NOT the fingerprint: the old UI showed those, and called it a fingerprint.
const ORG_B = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const LIST: PartnerList = {
  fingerprint: '0f1e2d3c4b5a6978',
  partners: [
    { id: ORG_B, name: '', fingerprint: '9988776655443322', state: 'active', budget: { budgetBits: 64, spentBits: 3 } },
    { id: 'c'.repeat(32), name: 'Vendor', fingerprint: 'abcdef0123456789', state: 'pending', budget: { budgetBits: 64, spentBits: 0 } },
  ],
};

const backend = (answers: { 'partner.list'?: PartnerList; 'gate.getPolicy'?: PolicyView }) => {
  const calls: { name: string; req: unknown }[] = [];
  const invoke = ((name: string, req: unknown) => {
    calls.push({ name, req });
    const res = (answers as Record<string, unknown>)[name];
    return res === undefined ? Promise.reject(new Error(`unexpected ${name}`)) : Promise.resolve(res);
  }) as Invoke;
  return { invoke, calls };
};

describe('partner list (B-07)', () => {
  it('asks partner.list with nothing and returns the backend answer unchanged', async () => {
    const { invoke, calls } = backend({ 'partner.list': LIST });
    expect(await loadPartnerList(invoke)).toEqual(LIST);
    expect(calls).toEqual([{ name: 'partner.list', req: {} }]);
  });

  it('every row carries the backend fingerprint, not a prefix of the id', () => {
    const rows = partnerRows(LIST);
    expect(rows.map((r) => r.fingerprint)).toEqual(LIST.partners.map((p) => p.fingerprint));
    expect(rows[0]?.fingerprint).not.toBe(ORG_B.slice(0, 16));
    expect(rows.map((r) => r.state)).toEqual(['active', 'pending']);
    expect(rows[0]?.budget).toEqual({ budgetBits: 64, spentBits: 3 });
  });

  // The screens cannot be rendered under node (Atlaskit's styles need a bundler), so the page source is checked: every
  // fingerprint it shows is a field the backend returned, passed on as it came.
  it('the Veil page shows only backend fingerprints, and works none out of an id', () => {
    const source = readFileSync('static/veil/PartnersTab.tsx', 'utf8');
    const shown = [...source.matchAll(/<Fingerprint\b[^>]*\bvalue=\{([^}]*)\}/g)].map((m) => m[1]);
    expect(shown.length).toBeGreaterThanOrEqual(4); // this site (twice), the joined partner, each listed partner, the invitation
    const backendFields = ['list.data.fingerprint', 'joinedRow.fingerprint', 'p.fingerprint', 'invite.fingerprint'];
    for (const value of shown) expect(backendFields, `Fingerprint value={${value}}`).toContain(value);
    expect(source).not.toMatch(/fingerprintOf|fingerprintGroups|FINGERPRINT_CHARS/);
  });
});

describe('policy for a ticket (gate.getPolicy)', () => {
  it('fills the form from the saved policy, as the form edits it', async () => {
    const saved: PolicyView = { saved: true, schemaId: 'har/1', budgetBits: 8, labelOverrides: { status: 'secret' } };
    const { invoke, calls } = backend({ 'gate.getPolicy': saved });
    const loaded = await loadPolicy(invoke, 'ticket:ACME-12');
    expect(loaded).toEqual({ saved: true, value: { schemaId: 'har/1', budgetBits: 8, overrides: { status: 'secret' } } });
    expect(calls).toEqual([{ name: 'gate.getPolicy', req: { scope: 'ticket:ACME-12' } }]);
  });

  it('says so when the values are the gate defaults, and does not share the backend object', async () => {
    const view: PolicyView = { saved: false, schemaId: 'har/1', budgetBits: 16, labelOverrides: {} };
    const { invoke } = backend({ 'gate.getPolicy': view });
    const loaded = await loadPolicy(invoke, 'ticket:ACME-12');
    expect(loaded.saved).toBe(false);
    expect(loaded.value.overrides).toEqual({});
    expect(loaded.value.overrides).not.toBe(view.labelOverrides);
  });

  it('a backend error reaches the caller', async () => {
    const { invoke } = backend({});
    await expect(loadPolicy(invoke, 'ticket:ACME-12')).rejects.toThrow('unexpected gate.getPolicy');
  });

  it('is only asked for a complete ticket key', () => {
    for (const ok of ['ACME-12', 'a-1', 'AB_C-123456789']) expect(isIssueKey(ok), ok).toBe(true);
    for (const bad of ['', 'ACME', 'ACME-', '-12', '1ACME-12', 'ACME-1234567890', 'ACME 12', 'ACME-12 ', 'A'.repeat(17) + '-1']) {
      expect(isIssueKey(bad), bad).toBe(false);
    }
  });
});
