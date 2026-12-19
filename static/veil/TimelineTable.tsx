// The Inspector's table of crossings (design-doc §14, §20): a rule runs down it; a row sits left of the rule if it stayed
// local and right of it if it crossed. Position and words say it; the colour only agrees. Drawn from rows and a selection,
// so a test can read its markup.
import type { Crossing } from '@veil/core';
import { t } from '../shared/copy';
import type { CopyId } from '../shared/copy';
import { formatTime } from '../shared/format';
import { Button, CostLozenge } from '../shared/ui';

export const KIND_TEXT: Record<Crossing['kind'], CopyId> = {
  probe: 'tx.insp.row.probe',
  answer: 'tx.insp.row.answer',
  refusal: 'tx.insp.row.refusal',
  head: 'tx.insp.row.head',
  proof: 'tx.insp.row.proof',
  closed: 'tx.insp.row.closed',
  bound: 'tx.insp.row.bound',
  disclosure: 'tx.insp.row.disclosure',
  undelivered: 'tx.insp.row.undelivered',
  completion: 'tx.insp.row.completion',
  'proof-rejected': 'tx.insp.row.proof.rejected',
  'completion-rejected': 'tx.insp.row.completion.rejected',
  'closure-rejected': 'tx.insp.row.closure.rejected',
  // Least-disclosure request (owner approval 2026-12-18): it crosses, so it sits right of the rule on both sites.
  'cheaper-request': 'tx.insp.row.cheaper',
  removed: 'tx.insp.row.removed', // live check 3, N4: this site's own act; nothing crossed
};

/** The asking side's own question rows (`role: 'asker'`) say what this site did, not what the data owner did (live-check bug 6). */
const ASKER_TEXT: Partial<Record<Crossing['kind'], CopyId>> = { probe: 'tx.insp.row.probe.sent', answer: 'tx.insp.row.answer.received' };

/**
 * The words of a row: a withheld answer is a `refusal` row with `withheld` set and is named apart from a refusal (D-30); a
 * proof that carried a sub-supplier's date says so; the asker's own rows have their own.
 */
export const rowText = (c: Crossing): CopyId =>
  c.withheld === true
    ? 'tx.insp.row.withheld'
    : c.upstream !== undefined ? 'tx.insp.row.proof.upstream' : (c.role === 'asker' ? ASKER_TEXT[c.kind] : undefined) ?? KIND_TEXT[c.kind];

/**
 * The cost a row shows. The asker's question row is written before the data owner prices it, so it shows the charge the
 * answer to it recorded (checked on arrival, SEC-10), or its own 0 while none came (live-check bug 6). Every other row
 * shows what it holds. ponytail: a scan per row; pages are INSPECTOR_PAGE_SIZE rows.
 */
export function shownCost(c: Crossing, rows: readonly Crossing[]): number {
  if (c.role !== 'asker' || c.kind !== 'probe') return c.costBits;
  return rows.find((r) => r.role === 'asker' && r.kind === 'answer' && r.ref === c.ref)?.costBits ?? c.costBits;
}

/** Rows that stayed on this site: a question it refused, a message it gave up on, a date or notice its own check did not accept. */
const LOCAL: ReadonlySet<Crossing['kind']> = new Set(['refusal', 'undelivered', 'proof-rejected', 'completion-rejected', 'closure-rejected', 'removed']);

export function TimelineTable(props: {
  rows: readonly Crossing[];
  /** `n` of the row whose details are open. */
  selected: number | undefined;
  /** The button is where focus returns when the details close. */
  onSelect: (crossing: Crossing, opener: HTMLElement) => void;
}) {
  const caption = t('tx.a11y.timeline');
  return (
    // A table wider than its frame scrolls here, so the scroll box can be reached and moved with the keyboard.
    <div className="vl-scroll" role="region" aria-label={caption} tabIndex={0}>
      <table className="vl-table vl-timeline">
        <caption className="vl-sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t('tx.insp.col.n')}</th>
            <th scope="col">{t('tx.insp.time')}</th>
            <th scope="col" className="vl-lane-local">{t('tx.cross.here')}</th>
            <th scope="col" className="vl-lane-cross">{t('tx.cross.there')}</th>
            <th scope="col">{t('tx.insp.cost')}</th>
            <th scope="col">{t('tx.insp.details')}</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((c) => {
            const crossed = !LOCAL.has(c.kind);
            const open = props.selected === c.n;
            return (
              <tr key={c.n} data-crossed={crossed} data-kind={c.kind} data-selected={open}>
                <th scope="row" className="vl-num">{c.n}</th>
                <td className="vl-time">{formatTime(c.at)}</td>
                <td className="vl-lane-local">{crossed ? null : t(rowText(c))}</td>
                <td className="vl-lane-cross">{crossed ? t(rowText(c)) : null}</td>
                <td><CostLozenge bits={shownCost(c, props.rows)} /></td>
                <td>
                  <Button
                    spacing="compact"
                    aria-label={t('tx.a11y.details', { n: c.n })}
                    aria-expanded={open}
                    onClick={(e) => { props.onSelect(c, e.currentTarget); }}
                  >
                    {t('tx.insp.details')}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
