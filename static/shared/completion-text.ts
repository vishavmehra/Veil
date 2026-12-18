// The two lines the Schedule tab adds for a completion (P2 evidence-backed completion). Wording is in copy.ts; both say what the
// supplier's log records and no more (I-7, design-doc §22).
import { COMPLETION_WINDOW_DAYS, type SentBound } from '@veil/core';
import { t } from './copy';
import type { ReceivedBound } from './received-bounds';

/** Customer: under a received date, once the supplier's log records its completion. */
export const receivedCompletionLine = (b: ReceivedBound): string | undefined =>
  b.completion === undefined ? undefined : t('tx.bound.completed', { d: b.completion.day });

/** Supplier: under a sent date, what became of the completion notice. */
export function sentCompletionLine(b: SentBound, partner: string): string | undefined {
  const c = b.completion;
  if (c === undefined) return undefined;
  if (c.state === 'sent') return t('tx.completion.sent', { d: c.day, partner });
  if (c.state === 'waiting') return t('tx.completion.waiting', { d: c.day });
  return t('tx.completion.late', { d: c.day, max: COMPLETION_WINDOW_DAYS });
}
