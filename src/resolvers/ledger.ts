// `ledger.get` and `ledger.setBudget` (technical-doc §4.1). The arithmetic is core's; only an administrator may move
// a budget, and the change is itself an entry on the account (I-3).
import { setBudget, type ResolverRequest, type ResolverResponse } from '@veil/core';
import type { Deps } from '../deps';
import { isOrg, isScope } from '../state/keys';
import { loadAccount, saveBudget } from '../state/ledger';
import { requireAdmin } from './gate';

export async function ledgerGet(
  deps: Deps,
  req: ResolverRequest<'ledger.get'>,
): Promise<ResolverResponse<'ledger.get'>> {
  if (!isOrg(req.partner) || !isScope(req.scope)) throw new Error('ledger: bad partner or scope');
  return loadAccount(deps, req.partner, req.scope);
}

export async function ledgerSetBudget(
  deps: Deps,
  req: ResolverRequest<'ledger.setBudget'>,
): Promise<ResolverResponse<'ledger.setBudget'>> {
  if (!isOrg(req.partner) || !isScope(req.scope)) throw new Error('ledger: bad partner or scope');
  await requireAdmin(deps);
  const account = await loadAccount(deps, req.partner, req.scope);
  const ref = `budget:${deps.now()}`;
  const { account: next, entry } = setBudget(
    account,
    req.budgetBits,
    ref,
    new Date(deps.now()).toISOString(),
  );
  await saveBudget(deps, next, entry);
  return entry;
}
