// Ledger persistence (technical-doc §3.4, §7.2; D-32, D-35). The arithmetic is core's (`charge`, `recordRefusal`,
// `setBudget`); this file only loads two accounts and writes what core returned. Entries are the truth: the balance is
// the last entry's `spentAfter`, and an entry key is claimed with create-if-absent, so two writers can never both
// believe they were first (a lost race fails the call, which the caller may retry).
import {
  DEFAULT_RELATIONSHIP_BUDGET_BITS,
  DEFAULT_TICKET_BUDGET_BITS,
  type Accounts,
  type LedgerAccount,
  type LedgerEntry,
  type OrgId,
  type Recorded,
} from '@veil/core';
import type { Deps } from '../deps';
import { K } from './keys';
import { loadPolicy } from './records';
import { unversioned } from './stored';

interface Header {
  v: 1;
  budgetBits: number;
}

type StoredEntry = LedgerEntry & { v: 1 };

export const RELATIONSHIP = 'relationship';

async function budgetOf(deps: Deps, partner: OrgId, scope: string): Promise<number> {
  const header = await deps.store.get<Header>(K.ledger(partner, scope));
  if (header !== undefined) return header.budgetBits;
  if (scope === RELATIONSHIP) return DEFAULT_RELATIONSHIP_BUDGET_BITS;
  return (await loadPolicy(deps, scope))?.budgetBits ?? DEFAULT_TICKET_BUDGET_BITS;
}

export async function loadAccount(deps: Deps, partner: OrgId, scope: string): Promise<LedgerAccount> {
  const rows = await deps.store.list<StoredEntry>(K.ledgerEntries(partner, scope));
  const entries = rows.map((r) => unversioned(r.value)).sort((a, b) => a.n - b.n);
  entries.forEach((e, i) => {
    if (e.n !== i) throw new Error(`ledger: entries of ${scope} are not consecutive`);
  });
  const last = entries[entries.length - 1];
  return {
    partner,
    scope,
    budgetBits: await budgetOf(deps, partner, scope),
    spentBits: last?.spentAfter ?? 0,
    entries,
  };
}

/** The ticket account and the relationship account of one partner: what every charge hits (D-32). */
export async function loadAccounts(deps: Deps, partner: OrgId, ticketScope: string): Promise<Accounts> {
  return {
    ticket: await loadAccount(deps, partner, ticketScope),
    relationship: await loadAccount(deps, partner, RELATIONSHIP),
  };
}

async function claim(deps: Deps, partner: OrgId, scope: string, entry: LedgerEntry): Promise<void> {
  const stored: StoredEntry = { v: 1, ...entry };
  if (!(await deps.store.createIfAbsent(K.ledgerEntry(partner, scope, entry.n), stored))) {
    throw new Error(`ledger: another write took entry ${entry.n} of ${scope}; retry`);
  }
}

/** Writes the two entries `charge` or `recordRefusal` produced. Called before anything else records the crossing (P-14). */
export async function saveRecorded(
  deps: Deps,
  partner: OrgId,
  ticketScope: string,
  rec: Recorded,
): Promise<void> {
  await claim(deps, partner, ticketScope, rec.entries[0]);
  await claim(deps, partner, RELATIONSHIP, rec.entries[1]);
}

/** Persists a `setBudget` result: the entry first, then the new limit. */
export async function saveBudget(deps: Deps, account: LedgerAccount, entry: LedgerEntry): Promise<void> {
  await claim(deps, account.partner, account.scope, entry);
  const header: Header = { v: 1, budgetBits: account.budgetBits };
  await deps.store.set(K.ledger(account.partner, account.scope), header);
}
