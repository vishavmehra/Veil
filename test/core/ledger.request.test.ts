// A least-disclosure request is a crossing (I-3) that carries no data about the file, so both sites write it to the ledger
// at 0 bits (owner approval 2026-12-18). `recordRequest` is that entry: like a refusal, it never refuses and never moves a
// balance, not even on an account whose budget was lowered below what it has spent.
import { describe, expect, it } from 'vitest';
import { charge, recordRequest, setBudget } from '../../packages/core/src/ledger/ledger';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';

const AT = '2026-12-18T10:00:00.000Z';
const acct = (scope: string, budgetBits: number, partner = 'org-v'): LedgerAccount => ({ partner, scope, budgetBits, spentBits: 0, entries: [] });
const pair = () => ({ ticket: acct('ticket:ACME-1', 16), relationship: acct('relationship', 64) });

describe('recordRequest', () => {
  it('writes a 0-bit cheaper-request entry on both accounts, after what is there', () => {
    const charged = charge(pair(), 2, 'p-1', AT).accounts;
    const { accounts, entries } = recordRequest(charged, 'p-1', AT);
    expect(entries).toEqual([
      { n: 1, at: AT, kind: 'cheaper-request', ref: 'p-1', costBits: 0, spentAfter: 2 },
      { n: 1, at: AT, kind: 'cheaper-request', ref: 'p-1', costBits: 0, spentAfter: 2 },
    ]);
    expect(accounts.ticket.spentBits).toBe(2);
    expect(accounts.relationship.spentBits).toBe(2);
    expect(charged.ticket.entries).toHaveLength(1); // input untouched
  });

  it('is written even when the budget is below what was spent: it costs nothing, so there is nothing to refuse', () => {
    const charged = charge(pair(), 3, 'p-1', AT).accounts;
    const lowered = { ...charged, ticket: setBudget(charged.ticket, 1, 'b', AT).account };
    expect(() => charge(lowered, 0, 'p-2', AT)).toThrow(); // a charge, even of 0, is refused over budget
    expect(recordRequest(lowered, 'p-1', AT).accounts.ticket.spentBits).toBe(3);
  });

  it('refuses accounts that are not one partner\'s ticket and relationship pair', () => {
    expect(() => recordRequest({ ticket: acct('ticket:A-1', 16), relationship: acct('relationship', 64, 'other') }, 'p', AT)).toThrow();
    expect(() => recordRequest({ ticket: acct('relationship', 16), relationship: acct('relationship', 64) }, 'p', AT)).toThrow();
  });
});
