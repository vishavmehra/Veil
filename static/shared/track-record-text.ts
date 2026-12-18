// The sentences of the track record, kept apart from the component so they can be tested. All wording is in copy.ts.
// It says what the ticket did against a verified date, and no more: not "on time", not "delivered", not a promise
// (design-doc §12.5, §22 rule 4).
import type { BoundResult, TrackRecord } from '@veil/core';
import { t } from './copy';
import type { CopyId } from './copy';
import { formatTime } from './format';

const dayText = (n: number): string => (n === 1 ? t('tx.track.day.one') : t('tx.track.day.many', { n }));

const ROW_COPY: Record<BoundResult['outcome'], CopyId> = {
  within: 'tx.track.row.within',
  after: 'tx.track.row.late',
  overdue: 'tx.track.row.overdue',
  open: 'tx.track.row.open',
  unscored: 'tx.track.row.unscored',
};

// P2: a date the supplier's log backs is scored from the log, never from the ticket, so it has its own sentences.
const BACKED_COPY: Record<BoundResult['outcome'], CopyId> = {
  within: 'tx.track.row.backed.within',
  after: 'tx.track.row.backed.late',
  unscored: 'tx.track.row.backed.early',
  overdue: 'tx.track.row.backed.late', // not reachable: a log day always decides
  open: 'tx.track.row.backed.early', // not reachable
};

/** One verified date and what became of the ticket it was asked for (or what the supplier's log records, when it backs the date). */
export function trackRowText(r: BoundResult): string {
  return t(r.evidence === undefined ? ROW_COPY[r.outcome] : BACKED_COPY[r.outcome], {
    issue: r.bound.issueKey,
    b: r.bound.days,
    when: formatTime(new Date(r.bound.verifiedAt).toISOString()),
    taken: r.workingDays === undefined ? '' : dayText(r.workingDays),
    day: r.evidence === undefined ? '' : new Date(r.evidence.at).toISOString().slice(0, 10),
  });
}

/**
 * The counts line. A date has "ended" once its ticket was resolved or its window passed. Dates the supplier's log backs are
 * counted on their own line, so the ticket counts stay about tickets.
 */
export function trackSummaryText(rec: TrackRecord): string {
  const backed = rec.results.filter((r) => r.evidence !== undefined);
  const own = backed.length === 0 ? rec.results : rec.results.filter((r) => r.evidence === undefined);
  const count = (list: readonly BoundResult[], o: BoundResult['outcome']): number => list.filter((r) => r.outcome === o).length;
  const ended = count(own, 'within') + count(own, 'after') + count(own, 'overdue');
  const backedEnded = count(backed, 'within') + count(backed, 'after');
  const unscored = count(own, 'unscored') + count(backed, 'unscored');
  return [
    ended > 0 ? t('tx.track.summary', { n: ended, k: count(own, 'within') }) : backedEnded === 0 ? t('tx.track.none.ended') : '',
    backedEnded === 0 ? '' : t('tx.track.backed.summary', { n: backedEnded, k: count(backed, 'within') }),
    count(own, 'open') === 0 ? '' : t('tx.track.running', { n: count(own, 'open') }),
    unscored === 0 ? '' : t('tx.track.unscored', { n: unscored }),
  ]
    .filter((s) => s !== '')
    .join(' ');
}

/** The note under the list: the limit, and when a row uses the supplier's log, what that is. */
export const trackNotes = (rec: TrackRecord): string[] => [
  t('tx.track.note'),
  ...(rec.results.some((r) => r.evidence !== undefined) ? [t('tx.track.note.backed')] : []),
];
