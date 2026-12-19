// Accessibility logic with no React and no I/O, so tests drive it: the tab keys, "what is new since the screen first
// loaded", and the sentences a screen reader hears when an answer, a refusal or a question arrives (design-doc §21).
// Everything spoken comes from words the screen already shows (an answer's own form, a rule's fixed headline, a cost);
// nothing here reads a file or adds a claim (I-1, I-7).
import type { AnswerItem, Crossing, InboxItem } from '@veil/core';
import { answerLine, refusedHeadline, sentStatus } from './asker-view';
import { t } from './copy';
import type { CopyId } from './copy';
import type { Derivation } from './derive';
import { formatCost, partnerLabel, refusalText } from './format';

/**
 * Where the tab list sends focus for a key, as in the ARIA tab pattern: arrows move one step and wrap, Home and End jump
 * to the ends. `undefined` for any other key, so the caller leaves the event alone.
 */
export function nextTabIndex(count: number, at: number, key: string): number | undefined {
  if (count <= 0) return undefined;
  switch (key) {
    case 'ArrowRight':
      return (at + 1) % count;
    case 'ArrowLeft':
      return (at + count - 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

/**
 * The ids in `ids` not seen before. The first list only seeds what is known, so opening a screen never reads out
 * everything already on it; only what arrives afterwards is new.
 */
export function freshIds(seen: ReadonlySet<string> | undefined, ids: readonly string[]): { fresh: string[]; seen: Set<string> } {
  const next = new Set(seen ?? []);
  const fresh = seen === undefined ? [] : ids.filter((id) => !seen.has(id));
  for (const id of ids) next.add(id);
  return { fresh, seen: next };
}

/** An answer that came back to the asker: the answer in words, then its cost. */
export const answerAnnouncement = (a: AnswerItem): string => t('tx.a11y.answer', { answer: answerLine(a), cost: formatCost(a.costBits) });

/**
 * What became of a question the asker sent, when the customer's side answered with a notice instead of an answer: the
 * rule's fixed words for a refusal, or the "withheld" sentence. `undefined` for a row that is not a notice for `probe`.
 */
export function noticeAnnouncement(probe: { id: string; text: string }, notice: Crossing): string | undefined {
  if (notice.kind === 'cheaper-request' && notice.ref === probe.id) return t('tx.ask.panel.title'); // least-disclosure request
  if (notice.kind !== 'refusal' || notice.ref !== probe.id) return undefined;
  const status = sentStatus(probe, [notice]);
  if (status.kind === 'refused') return `${t('tx.status.refused')}. ${refusedHeadline(status.rule)}`;
  return status.kind === 'withheld' ? t('tx.status.withheld') : undefined;
}

/** A question that reached the data owner's inbox: who asked, and either its cost or that it was refused and why. */
export function inboxAnnouncement(item: InboxItem): string {
  const who = t('tx.a11y.question', { partner: partnerLabel(item.probe.sender) });
  if (item.decision.kind === 'refuse') return `${who} ${t('tx.status.refused')}. ${refusalText(item.decision.rule, '').headline}`;
  return `${who} ${formatCost(item.decision.costBits)}.`;
}

/**
 * The draft's headline: released only when the gate would release it. A question can type and still be refused (a Sealed
 * dependency), so typing alone is not enough. Live check 2026-12-19: the panel said "would be released" over a refusal.
 */
export const draftHeadline = (draft: Derivation): CopyId =>
  draft.ok && draft.decision.kind === 'release' ? 'tx.panel.draft.ok' : 'tx.panel.draft.refused';

/** How the gate would rule on the question being written, in one sentence, for a pause in typing. Empty for no draft. */
export function draftAnnouncement(draft: Derivation | undefined): string {
  if (draft === undefined) return '';
  if (!draft.ok) return `${t('tx.panel.draft.refused')} ${refusalText(draft.rule, '').headline}`;
  if (draft.decision.kind === 'refuse') return `${t('tx.panel.draft.refused')} ${refusalText(draft.decision.rule, '').headline}`;
  return `${t('tx.panel.draft.ok')} ${t('tx.panel.draft.cost')}: ${formatCost(draft.decision.costBits)}.`;
}
