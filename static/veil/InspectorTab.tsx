// The Inspector (design-doc §14): every crossing between the two companies, with its cost and no data values.
// A row's detail drawer shows the question as received, how it was checked, and the one answer that left. The drawer and the
// transcript panel are fetched when first drawn (./lazy-parts); the table and the budget are what the first paint needs.
import type { Crossing, TranscriptEntry } from '@veil/core';
import { Suspense, useEffect, useRef, useState } from 'react';
import { forgeInvoke, ticketScope } from '../shared/bridge';
import { t } from '../shared/copy';
import { partnerWithId } from '../shared/format';
import { usePoll } from '../shared/hooks';
import { isIssueKey } from '../shared/scope';
import { BudgetMeter, Button, Card, Empty, ErrorNote, Field, Titled } from '../shared/ui';
import { InspectorDrawer, TranscriptPanel } from './lazy-parts';
import { PartnerPicker, usePartners } from './PartnerPicker';
import { shownCost, TimelineTable } from './TimelineTable';

/**
 * The transcript entry a row opens. The gate writes two for an answered question, the decision and then the answer, both
 * under the question's id; the one with the answer holds everything the first does (live-check bug 4).
 */
export function entryFor(entries: readonly TranscriptEntry[], ref: string): TranscriptEntry | undefined {
  const mine = entries.filter((e) => e.probeId === ref);
  return mine.find((e) => e.answer !== undefined) ?? mine[0];
}

export function InspectorTab() {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // From the partner list, not read once from the browser's memory: a fresh browser has none until the list has loaded.
  const { partners } = usePartners();
  const partner = chosen ?? partners[0]?.id;
  const partnerText = partnerWithId(partner, partners); // the id stays beside a name: a label is not the identity (I-7)
  const [ticket, setTicket] = useState('');
  // Only a whole key narrows anything: a key half typed ("DEMO-") is not yet a ticket, and the backend would refuse it.
  const scope = isIssueKey(ticket.trim()) ? ticketScope(ticket.trim()) : undefined;

  // The ticket key narrows the table too, on the backend before paging (live-check bug 11).
  const only = scope === undefined ? {} : { scope };
  const first = usePoll(
    partner === undefined ? null : () => forgeInvoke('inspector.timeline', { partner, cursor: null, ...only }),
    4000,
    [partner, scope],
  );
  const [more, setMore] = useState<Crossing[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [moreError, setMoreError] = useState<string | undefined>(undefined);
  useEffect(() => {
    setMore([]);
    setCursor(undefined);
  }, [partner, scope]);

  const entries = usePoll(
    partner === undefined || scope === undefined ? null : () => forgeInvoke('inspector.export', { partner, scope }),
    6000,
    [partner, scope],
  );
  const ledger = usePoll(
    partner === undefined || scope === undefined ? null : () => forgeInvoke('ledger.get', { partner, scope }),
    6000,
    [partner, scope],
  );

  const [selected, setSelected] = useState<Crossing | undefined>(undefined);
  const opener = useRef<HTMLElement | null>(null);

  const rows = [...new Map([...(first.data?.items ?? []), ...more].map((c) => [c.n, c])).values()].sort((a, b) => a.n - b.n);
  const nextCursor = cursor === undefined ? first.data?.next ?? null : cursor;

  async function showMore(): Promise<void> {
    if (partner === undefined || nextCursor === null) return;
    setMoreError(undefined);
    try {
      const page = await forgeInvoke('inspector.timeline', { partner, cursor: nextCursor, ...only });
      setMore((prev) => [...prev, ...page.items]);
      setCursor(page.next);
    } catch (e) {
      setMoreError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Titled title={t('tx.insp.title')}>
      <p className="vl-muted">{t('tx.insp.subtitle', { partner: partnerText })}</p>
      <Card title={t('tx.insp.partner')} id="insp-select">
        <PartnerPicker value={chosen} onChange={setChosen} />
        <Field label={t('tx.insp.ticket')}>
          <input type="text" value={ticket} onChange={(e) => { setTicket(e.target.value); }} />
        </Field>
        {ledger.data === undefined ? null : (
          <BudgetMeter title={t('tx.insp.budget')} spent={ledger.data.spentBits} budget={ledger.data.budgetBits} />
        )}
      </Card>

      <Card title={t('tx.insp.title')} id="timeline">
        {first.error === undefined ? null : <ErrorNote message={t('tx.insp.error', { reason: first.error })} />}
        {rows.length === 0 ? <Empty>{t('tx.insp.empty')}</Empty> : (
          <TimelineTable
            rows={rows}
            selected={selected?.n}
            onSelect={(c, button) => { opener.current = button; setSelected(c); }}
          />
        )}
        {nextCursor === null ? null : <Button onClick={() => { void showMore(); }}>{t('tx.insp.more')}</Button>}
        {moreError === undefined ? null : <ErrorNote message={moreError} />}
      </Card>

      {selected === undefined ? null : (
        <Suspense fallback={null}>
          <InspectorDrawer
            crossing={selected}
            entry={entryFor(entries.data ?? [], selected.ref)}
            partner={partner}
            cost={shownCost(selected, rows)}
            onClose={() => {
              setSelected(undefined);
              opener.current?.focus(); // back to the row's button, not to the top of the page
            }}
          />
        </Suspense>
      )}

      {scope === undefined ? null : (
        <Suspense fallback={null}>
          <TranscriptPanel partner={partner} partnerText={partnerText} scope={scope} title={t('tx.insp.export')} />
        </Suspense>
      )}
    </Titled>
  );
}
