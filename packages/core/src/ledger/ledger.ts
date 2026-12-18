// Ledger arithmetic (technical-doc §5.6, D-32). Protected logic P-6: charge before evaluation, no refunds, so
// the balance never depends on data. Pure: the adapter persists the returned accounts and passes `at` in.
import { MAX_TICKET_BUDGET_BITS } from '../config';
import { ProbeError } from '../errors';
import type { LedgerAccount, LedgerEntry } from '../types/ledger';

/** The two accounts every crossing hits (D-32): the ticket's and the partner relationship's. */
export interface Accounts {
  ticket: LedgerAccount;
  relationship: LedgerAccount;
}

export interface Recorded {
  accounts: Accounts;
  entries: [ticket: LedgerEntry, relationship: LedgerEntry];
}

/** True when charging `cost` would take the account over its budget. Landing exactly on it is allowed. */
export function exceeds(account: LedgerAccount, cost: number): boolean {
  return account.spentBits + cost > account.budgetBits;
}

/**
 * Charges both accounts in one step, or neither: refuses `budget-exceeded` if either would exceed.
 * There is deliberately no refund: a charge stands whatever happens after it.
 */
export function charge(
  accounts: Accounts,
  cost: number,
  ref: string,
  at: string,
  kind: 'probe' | 'bound' | 'disclosure' = 'probe',
): Recorded {
  if (!Number.isSafeInteger(cost) || cost < 0)
    throw new RangeError(`a charge is a non-negative integer, not ${cost}`);
  checkPair(accounts);
  if (exceeds(accounts.ticket, cost) || exceeds(accounts.relationship, cost)) {
    throw new ProbeError('budget-exceeded', `a charge of ${cost} bits is more than the budget left`);
  }
  return recordBoth(accounts, kind, cost, ref, at);
}

/** A refusal is a crossing too (I-3): a 0-bit entry on both accounts. */
export function recordRefusal(accounts: Accounts, ref: string, at: string): Recorded {
  checkPair(accounts);
  return recordBoth(accounts, 'refusal', 0, ref, at);
}

/**
 * A least-disclosure request crossed (owner approval 2026-12-18): a 0-bit entry on both accounts, like a refusal. It names a
 * question and a cheaper form of it, never data, so it is never priced and never refused for budget.
 */
export function recordRequest(accounts: Accounts, ref: string, at: string): Recorded {
  checkPair(accounts);
  return recordBoth(accounts, 'cheaper-request', 0, ref, at);
}

/** The owner changes one account's budget. Spending is untouched; a budget below it just stops charges. */
export function setBudget(
  account: LedgerAccount,
  budgetBits: number,
  ref: string,
  at: string,
): { account: LedgerAccount; entry: LedgerEntry } {
  if (!Number.isSafeInteger(budgetBits) || budgetBits < 0) {
    throw new RangeError(`a budget is a non-negative integer, not ${budgetBits}`);
  }
  if (account.scope !== 'relationship' && budgetBits > MAX_TICKET_BUDGET_BITS) {
    throw new RangeError(`a ticket budget is at most ${MAX_TICKET_BUDGET_BITS} bits`);
  }
  const { account: next, entry } = append(account, 'budget-change', 0, ref, at);
  return { account: { ...next, budgetBits }, entry };
}

function checkPair({ ticket, relationship }: Accounts): void {
  if (ticket.partner !== relationship.partner)
    throw new Error('ledger: ticket and relationship accounts belong to different partners');
  if (relationship.scope !== 'relationship' || ticket.scope === 'relationship') {
    throw new Error('ledger: expected a ticket account and the relationship account');
  }
}

function recordBoth(
  accounts: Accounts,
  kind: LedgerEntry['kind'],
  cost: number,
  ref: string,
  at: string,
): Recorded {
  const t = append(accounts.ticket, kind, cost, ref, at);
  const r = append(accounts.relationship, kind, cost, ref, at);
  return { accounts: { ticket: t.account, relationship: r.account }, entries: [t.entry, r.entry] };
}

// ponytail: `n` is the account's entry count, so the adapter must load all entries before appending.
function append(account: LedgerAccount, kind: LedgerEntry['kind'], cost: number, ref: string, at: string) {
  const spentAfter = account.spentBits + cost;
  const entry: LedgerEntry = { n: account.entries.length, at, kind, ref, costBits: cost, spentAfter };
  return { account: { ...account, spentBits: spentAfter, entries: [...account.entries, entry] }, entry };
}
