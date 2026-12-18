import { describe, expect, it } from 'vitest';
import { MAX_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import { ProbeError } from '../../packages/core/src/errors';
import * as ledger from '../../packages/core/src/ledger/ledger';
import { charge, recordRefusal, setBudget } from '../../packages/core/src/ledger/ledger';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';

const AT = '2026-12-17T10:00:00.000Z';
const acct = (scope: string, budgetBits: number, spentBits = 0, partner = 'org-v'): LedgerAccount => ({
  partner,
  scope,
  budgetBits,
  spentBits,
  entries: [],
});
const pair = (t = 16, ts = 0, r = 64, rs = 0) => ({
  ticket: acct('ticket:ACME-1', t, ts),
  relationship: acct('relationship', r, rs),
});

describe('charge (P-6, D-32)', () => {
  it('charges both accounts in one step and records spentAfter', () => {
    const { accounts, entries } = charge(pair(16, 3, 64, 10), 2, 'p-1', AT);
    expect(accounts.ticket.spentBits).toBe(5);
    expect(accounts.relationship.spentBits).toBe(12);
    expect(entries).toEqual([
      { n: 0, at: AT, kind: 'probe', ref: 'p-1', costBits: 2, spentAfter: 5 },
      { n: 0, at: AT, kind: 'probe', ref: 'p-1', costBits: 2, spentAfter: 12 },
    ]);
    expect(accounts.ticket.entries).toEqual([entries[0]]);
    expect(accounts.relationship.entries).toEqual([entries[1]]);
  });

  it('numbers entries per account and never mutates its input', () => {
    const start = pair();
    const once = charge(start, 1, 'p-1', AT).accounts;
    const twice = charge(once, 0, 'p-2', AT);
    expect(twice.entries.map((e) => e.n)).toEqual([1, 1]);
    expect(start).toEqual(pair());
    expect(once.ticket.entries).toHaveLength(1);
  });

  it('allows a charge that lands exactly on the budget', () => {
    expect(charge(pair(16, 15), 1, 'p', AT).accounts.ticket.spentBits).toBe(16);
    expect(charge(pair(16, 0, 64, 63), 1, 'p', AT).accounts.relationship.spentBits).toBe(64);
  });

  it('refuses budget-exceeded if either account would go one bit over', () => {
    for (const accounts of [pair(16, 16), pair(16, 0, 64, 64), pair(1, 0, 1, 0)]) {
      const cost = accounts.ticket.budgetBits === 1 ? 2 : 1;
      expect(() => charge(accounts, cost, 'p', AT)).toThrow(ProbeError);
      expect(() => charge(accounts, cost, 'p', AT)).toThrow(
        expect.objectContaining({ rule: 'budget-exceeded' }),
      );
    }
  });

  it('records 0-bit charges for Public probes', () => {
    const { entries } = charge(pair(0, 0, 0, 0), 0, 'p', AT);
    expect(entries.map((e) => e.costBits)).toEqual([0, 0]);
  });

  it('charges bound proofs with kind "bound"', () => {
    expect(charge(pair(), 4, 'proof-1', AT, 'bound').entries[0]?.kind).toBe('bound');
  });

  it('accepts only non-negative integer costs', () => {
    for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => charge(pair(), bad, 'p', AT)).toThrow(RangeError);
  });

  it('refuses mismatched account pairs', () => {
    const p = pair();
    expect(() => charge({ ...p, relationship: acct('relationship', 64, 0, 'other') }, 1, 'p', AT)).toThrow();
    expect(() => charge({ ticket: p.relationship, relationship: p.ticket }, 1, 'p', AT)).toThrow();
  });
});

describe('recordRefusal', () => {
  it('writes a 0-bit refusal entry on both accounts and spends nothing', () => {
    const { accounts, entries } = recordRefusal(pair(16, 4, 64, 9), 'p-9', AT);
    expect(entries).toEqual([
      { n: 0, at: AT, kind: 'refusal', ref: 'p-9', costBits: 0, spentAfter: 4 },
      { n: 0, at: AT, kind: 'refusal', ref: 'p-9', costBits: 0, spentAfter: 9 },
    ]);
    expect(accounts.ticket.spentBits).toBe(4);
  });

  it('is recorded even when the budget is exhausted', () => {
    expect(recordRefusal(pair(1, 1, 1, 1), 'p', AT).entries).toHaveLength(2);
  });
});

describe('setBudget', () => {
  it('changes the budget and writes a budget-change entry', () => {
    const { account, entry } = setBudget(acct('ticket:A', 16, 5), 32, 'policy-1', AT);
    expect(account.budgetBits).toBe(32);
    expect(account.spentBits).toBe(5);
    expect(entry).toEqual({
      n: 0,
      at: AT,
      kind: 'budget-change',
      ref: 'policy-1',
      costBits: 0,
      spentAfter: 5,
    });
  });

  it('may lower a budget below what is spent (no refund, just no more charges)', () => {
    const { account } = setBudget(acct('ticket:A', 16, 10), 4, 'policy-2', AT);
    expect(() => charge({ ticket: account, relationship: acct('relationship', 64) }, 1, 'p', AT)).toThrow(
      ProbeError,
    );
  });

  it('caps ticket budgets at MAX_TICKET_BUDGET_BITS and rejects non-integers', () => {
    expect(setBudget(acct('ticket:A', 16), MAX_TICKET_BUDGET_BITS, 'x', AT).account.budgetBits).toBe(
      MAX_TICKET_BUDGET_BITS,
    );
    expect(() => setBudget(acct('ticket:A', 16), MAX_TICKET_BUDGET_BITS + 1, 'x', AT)).toThrow(RangeError);
    expect(() => setBudget(acct('ticket:A', 16), -1, 'x', AT)).toThrow(RangeError);
    expect(() => setBudget(acct('ticket:A', 16), 1.5, 'x', AT)).toThrow(RangeError);
  });
});

describe('the ledger has no refund', () => {
  it('exports only charge, exceeds, recordRefusal, recordRequest (0 bits, least-disclosure request) and setBudget', () => {
    expect(Object.keys(ledger).sort()).toEqual(['charge', 'exceeds', 'recordRefusal', 'recordRequest', 'setBudget']);
  });
});
