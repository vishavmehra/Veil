// Pure helpers for the demo's supplier card (demo-script scenes 2 and 3). Nothing here calls the backend: the card does,
// and these turn what came back into the words and numbers it shows. Reads counts and days only (I-1).
import type { Crossing } from '@veil/core';
import { LADDER_DAYS } from '@veil/core';
import { t } from './copy';
import type { CopyId } from './copy';
import type { FlowResult, FlowStep } from './schedule-flow';

/** The days of every verified date this site received for one request, oldest first. */
export function boundHistory(crossings: readonly Crossing[], issueKey: string): number[] {
  const days: number[] = [];
  for (const c of [...crossings].sort((a, b) => a.n - b.n)) {
    if (c.kind === 'proof' && c.verifiedBound?.issueKey === issueKey) days.push(c.verifiedBound.days);
  }
  return days;
}

/** The newest date and, when it differs from the one before, what that was. Undefined until a date has arrived. */
export function boundNow(history: readonly number[]): { now: number; was: number | undefined } | undefined {
  const now = history[history.length - 1];
  if (now === undefined) return undefined;
  const before = history[history.length - 2];
  return { now, was: before !== undefined && before !== now ? before : undefined };
}

const STEP_TEXT: Record<FlowStep, CopyId> = {
  snapshot: 'tx.bound.step.snapshot',
  planning: 'tx.bound.step.planning',
  proving: 'tx.bound.step.proving',
  submitting: 'tx.bound.step.submitting',
};

export const flowStepText = (step: FlowStep): string => t(STEP_TEXT[step]);

const LARGEST_STEP = LADDER_DAYS[LADDER_DAYS.length - 1] ?? 0;

/** What the person is told when the supplier flow ends. The same words as the Schedule tab uses. */
export function flowResultText(result: FlowResult): string {
  switch (result.kind) {
    case 'sent':
      return t('tx.bound.sent.value', { b: result.boundDays });
    case 'unchanged':
      return t('tx.bound.unchanged', { b: result.boundDays });
    case 'beyond':
      return t('tx.bound.notsent.beyond', { max: LARGEST_STEP });
    case 'plan-error':
      return t('tx.bound.notsent.plan', { why: result.error });
    case 'locked':
      return t('tx.plan.needed');
    case 'failed':
      return t('tx.bound.failed');
    default: {
      const unreachable: never = result;
      return String(unreachable);
    }
  }
}
