// Policy and budget (design-doc §19, D-28): the owner's schema, ticket budget and label changes, and the budget a
// partner may spend on one ticket. Anything that lets more out needs a second click. The form starts from what
// `gate.getPolicy` returns for the ticket: the saved policy, or the defaults the gate applies until one is saved.
import { DEFAULT_TICKET_BUDGET_BITS, MAX_TICKET_BUDGET_BITS } from '@veil/core';
import { useEffect, useState } from 'react';
import { forgeInvoke, ticketScope } from '../shared/bridge';
import { t } from '../shared/copy';
import { PolicyForm } from '../shared/PolicyForm';
import type { PolicyValue } from '../shared/PolicyForm';
import { isIssueKey } from '../shared/scope';
import { loadPolicy } from '../shared/site-reads';
import type { LoadedPolicy } from '../shared/site-reads';
import { BudgetMeter, Button, Card, ErrorNote, Field, Muted, Titled } from '../shared/ui';
import { PartnerPicker, usePartners } from './PartnerPicker';

export function PolicyTab() {
  const [ticket, setTicket] = useState('');
  const scope = ticket.trim() === '' ? undefined : ticketScope(ticket.trim());
  const readyScope = isIssueKey(ticket.trim()) ? ticketScope(ticket.trim()) : undefined; // a complete key only
  const [loaded, setLoaded] = useState<(LoadedPolicy & { scope: string }) | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // From the partner list, not read once from the browser's memory: a fresh browser has none until the list has loaded (B-18).
  const { partners } = usePartners();
  const partner = chosen ?? partners[0]?.id;

  const [budget, setBudget] = useState(DEFAULT_TICKET_BUDGET_BITS);
  const [current, setCurrent] = useState<{ spent: number; budget: number } | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  // Read the ticket's policy once its key is complete. A response for a key that has since changed is dropped.
  useEffect(() => {
    setLoaded(undefined);
    setLoadError(undefined);
    if (readyScope === undefined) return;
    let alive = true;
    loadPolicy(forgeInvoke, readyScope).then(
      (p) => { if (alive) setLoaded({ ...p, scope: readyScope }); },
      (e: unknown) => { if (alive) setLoadError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { alive = false; };
  }, [readyScope]);

  async function savePolicy(value: PolicyValue): Promise<void> {
    if (scope === undefined) throw new Error(t('tx.portal.nokey'));
    await forgeInvoke('gate.setPolicy', {
      scope,
      schemaId: value.schemaId,
      budgetBits: value.budgetBits,
      ...(Object.keys(value.overrides).length > 0 ? { labelOverrides: value.overrides } : {}),
    });
    setLoaded((l) => (l === undefined ? l : { ...l, saved: true }));
  }

  const waiting = readyScope !== undefined && loaded === undefined && loadError === undefined;

  async function applyBudget(): Promise<void> {
    if (scope === undefined || partner === undefined) return;
    setError(undefined);
    setMessage(undefined);
    try {
      const account = await forgeInvoke('ledger.get', { partner, scope });
      if (budget > account.budgetBits && !confirming) {
        setCurrent({ spent: account.spentBits, budget: account.budgetBits });
        setConfirming(true);
        return;
      }
      const entry = await forgeInvoke('ledger.setBudget', { partner, scope, budgetBits: budget });
      setCurrent({ spent: entry.spentAfter, budget });
      setConfirming(false);
      setMessage(t('tx.set.saved'));
    } catch (e) {
      setError(t('tx.set.error', { reason: e instanceof Error ? e.message : String(e) }));
    }
  }

  return (
    <Titled title={t('tx.set.title')}>
      <Card title={t('tx.set.ticket')} id="pol-ticket">
        <Field label={t('tx.set.ticket')}>
          <input type="text" value={ticket} onChange={(e) => { setTicket(e.target.value); setConfirming(false); }} />
        </Field>
        {scope === undefined ? <Muted>{t('tx.portal.nokey')}</Muted> : null}
      </Card>

      <Card title={t('tx.portal.policy.title')} id="pol-policy">
        {waiting ? <Muted>{t('tx.common.loading')}</Muted> : (
          <PolicyForm
            key={loaded?.scope ?? 'none'}
            saveLabel={t('tx.set.save')}
            onSave={savePolicy}
            {...(loaded === undefined ? {} : { initial: loaded.value })}
          />
        )}
        {loaded === undefined ? null : <Muted>{loaded.saved ? t('tx.set.loaded.saved') : t('tx.set.loaded.default')}</Muted>}
        {loadError === undefined ? null : <ErrorNote message={loadError} />}
      </Card>

      <Card title={t('tx.set.budget.partner')} id="pol-budget">
        <PartnerPicker value={chosen} onChange={(id) => { setChosen(id); setConfirming(false); }} />
        <Field label={t('tx.portal.policy.budget')}>
          <input
            type="number"
            min={0}
            max={MAX_TICKET_BUDGET_BITS}
            value={budget}
            onChange={(e) => { setBudget(Math.max(0, Math.min(MAX_TICKET_BUDGET_BITS, Number(e.target.value) || 0))); setConfirming(false); }}
          />
        </Field>
        {confirming ? <p role="alert">{t('tx.set.budget.raise')}</p> : null}
        <Button appearance={confirming ? 'danger' : 'primary'} isDisabled={scope === undefined || partner === undefined} onClick={() => { void applyBudget(); }}>
          {confirming ? t('tx.set.confirm.budget') : t('tx.set.budget.apply')}
        </Button>
        {current === undefined ? null : <BudgetMeter title={t('tx.insp.budget')} spent={current.spent} budget={current.budget} />}
        {message === undefined ? null : <p role="status">{message}</p>}
        {error === undefined ? null : <ErrorNote message={error} />}
      </Card>
    </Titled>
  );
}
