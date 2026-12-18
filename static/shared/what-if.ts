// The what-if ladder on the supplier's Schedule tab (P2, design-doc §12.4). The plan is read once, through the call the
// staffing figure already makes (`schedule.snapshot`). Every scenario after that is worked out here, in the browser, by the
// same planners and ladder the verified date uses (packages/core/src/schedule/what-if.ts). Nothing in this file sends,
// commits, refreshes or asks the backend for anything else, and none of it uses the date's words (I-1, I-3, I-7).
import { BOUND_CIRCUIT, LADDER_DAYS, runWhatIf } from '@veil/core';
import type { Edge, Task, WhatIfChange, WhatIfError, WhatIfFigures, WhatIfResult } from '@veil/core';
import type { Invoke } from './bridge';
import { t } from './copy';

/** The plan as loaded: the padded lists, the milestone, and the issue key of each task (empty when the backend sent none). */
export interface WhatIfPlan {
  tasks: Task[];
  edges: Edge[];
  milestoneIdx: number;
  keys: string[];
}

export type LoadedWhatIf = { kind: 'ready'; plan: WhatIfPlan } | { kind: 'failed' };

const LARGEST_STEP = LADDER_DAYS[LADDER_DAYS.length - 1] ?? 0;

export async function loadWhatIfPlan(invoke: Invoke, milestone: string): Promise<LoadedWhatIf> {
  try {
    const snap = await invoke('schedule.snapshot', { milestone });
    return { kind: 'ready', plan: { tasks: snap.tasks, edges: snap.edges, milestoneIdx: snap.milestoneIdx, keys: snap.keys ?? [] } };
  } catch (e) {
    // The reason only, never the plan: the screen shows one fixed sentence (I-1).
    console.warn('veil: what-if plan failed:', e instanceof Error ? e.message : String(e));
    return { kind: 'failed' };
  }
}

/** A task the supplier can pick: its number in the plan, the name to show, and its remaining working days. */
export interface TaskChoice {
  idx: number;
  label: string;
  days: number;
}

const labelOf = (plan: WhatIfPlan, idx: number): string => {
  const key = plan.keys[idx];
  return key === undefined || key === '' ? t('tx.whatif.task.n', { n: idx + 1 }) : key;
};

/** The tasks that are in the plan, in plan order. Padding rows are not offered. */
export function taskChoices(plan: WhatIfPlan): TaskChoice[] {
  return plan.tasks.filter((x) => x.active === 1).map((x) => ({ idx: x.idx, label: labelOf(plan, x.idx), days: x.durationDays }));
}

export const daysText = (n: number): string => (n === 1 ? t('tx.whatif.day.one') : t('tx.whatif.day.many', { n }));

export type WhatIfOutcome = { kind: 'ok'; result: WhatIfResult } | { kind: 'error'; error: WhatIfError };

export function evaluateWhatIf(plan: WhatIfPlan, changes: readonly WhatIfChange[]): WhatIfOutcome {
  const r = runWhatIf(plan.tasks, plan.edges, plan.milestoneIdx, changes);
  return 'error' in r ? { kind: 'error', error: r.error } : { kind: 'ok', result: r };
}

/** A change is added only if the scenario still works with it; otherwise the scenario stays as it was and the reason is named. */
export function addChange(
  plan: WhatIfPlan,
  changes: readonly WhatIfChange[],
  change: WhatIfChange,
): { kind: 'added'; changes: WhatIfChange[] } | { kind: 'refused'; error: WhatIfError } {
  const next = [...changes, change];
  const out = evaluateWhatIf(plan, next);
  return out.kind === 'error' ? { kind: 'refused', error: out.error } : { kind: 'added', changes: next };
}

/**
 * The change a form describes. `days` is the text of the box, so a blank or a stray letter reaches the planner as a number
 * it refuses ('bad-change') and the screen says why; nothing is guessed here.
 */
export function buildChange(kind: WhatIfChange['kind'], task: number, by: number, days: string): WhatIfChange {
  switch (kind) {
    case 'slip':
      return { kind, task, days: days.trim() === '' ? Number.NaN : Number(days) };
    case 'remove':
      return { kind, task };
    case 'block':
      return { kind, task, by };
    case 'wait':
      return { kind, task, days: days.trim() === '' ? Number.NaN : Number(days) };
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function describeChange(plan: WhatIfPlan, change: WhatIfChange): string {
  const task = labelOf(plan, change.task);
  switch (change.kind) {
    case 'slip':
      return change.days >= 0
        ? t('tx.whatif.change.more', { task, days: daysText(change.days) })
        : t('tx.whatif.change.less', { task, days: daysText(-change.days) });
    case 'remove':
      return t('tx.whatif.change.remove', { task });
    case 'block':
      return t('tx.whatif.change.block', { task, by: labelOf(plan, change.by) });
    case 'wait':
      return t('tx.whatif.change.wait', { task, days: daysText(change.days) });
    default: {
      const unreachable: never = change;
      return String(unreachable);
    }
  }
}

const stepText = (step: number | 'beyond'): string =>
  step === 'beyond' ? t('tx.whatif.stepname.beyond', { max: LARGEST_STEP }) : t('tx.whatif.stepname', { n: step });

function errorLine(error: WhatIfError): string {
  switch (error) {
    case 'cycle':
      return t('tx.whatif.error.cycle');
    case 'bad-edge':
      return t('tx.whatif.error.bad-edge');
    case 'bad-milestone':
      return t('tx.whatif.error.bad-milestone');
    case 'bad-change':
      return t('tx.whatif.error.bad-change');
    case 'no-room':
      return t('tx.whatif.error.no-room');
    default: {
      const unreachable: never = error;
      return String(unreachable);
    }
  }
}

/** The line for a change that was refused: the reason, in one sentence. */
export const refusalLine = errorLine;

/** The figure and step a date from this build is made from (P1 item 3: BOUND_CIRCUIT), so "the steps your partner sees" is true. */
const sentFigure = (f: WhatIfFigures): { days: number; step: number | 'beyond' } =>
  BOUND_CIRCUIT === 'staffed' ? { days: f.staffedDays, step: f.staffedStep } : { days: f.parallelDays, step: f.step };

function figuresLines(before: WhatIfFigures, after: WhatIfFigures): string[] {
  const [b, a] = [sentFigure(before), sentFigure(after)];
  const head =
    b.days !== a.days
      ? t('tx.whatif.head.moved', { after: daysText(a.days), before: daysText(b.days) })
      : t('tx.whatif.head.same', { after: daysText(a.days) });
  const step =
    b.step === a.step
      ? t('tx.whatif.step.same', { to: stepText(a.step) })
      : t('tx.whatif.step.moved', { from: stepText(b.step), to: stepText(a.step) });
  // Counting people only changes anything when people are on the plan (staffing.ts); then the other figure is shown too.
  const other =
    before.people === 0 && after.people === 0
      ? []
      : BOUND_CIRCUIT === 'staffed'
        ? [t('tx.whatif.unstaffed', { before: daysText(before.parallelDays), after: daysText(after.parallelDays) })]
        : [t('tx.whatif.staffed', { before: daysText(before.staffedDays), after: daysText(after.staffedDays) })];
  return [head, step, ...other];
}

/** What the card says about a scenario, one sentence per entry, in order. Words come from copy.ts only. */
export function whatIfLines(outcome: WhatIfOutcome): string[] {
  if (outcome.kind === 'error') return [errorLine(outcome.error)];
  return [...figuresLines(outcome.result.before, outcome.result.after), t('tx.whatif.local')];
}
