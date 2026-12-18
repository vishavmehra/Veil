// The "with staffing" figure on the supplier's Schedule tab (P1 item 3, design-doc §12.4). It reads the plan the backend
// already hands over for a verified date (`schedule.snapshot`), counts one person doing one task at a time, and shows the
// result to the supplier. It calls nothing else: no commit, no submit, no refresh. The figure never leaves this device and
// never uses the date's words. Whether the dates this site sends are made from it is BOUND_CIRCUIT (P1 item 3): with
// 'staffed' they are (only the step leaves, with a date), with 'parallel' they are not, and the last line says which.
import { BOUND_CIRCUIT, LADDER_DAYS, pickBound, planStaffed } from '@veil/core';
import type { PlanError } from '@veil/core';
import type { Invoke } from './bridge';
import { t } from './copy';

export type StaffingPreview =
  | { kind: 'ok'; staffedDays: number; precedenceDays: number; people: number; step: number | 'beyond' }
  | { kind: 'plan-error'; error: PlanError }
  | { kind: 'failed' };

const LARGEST_STEP = LADDER_DAYS[LADDER_DAYS.length - 1] ?? 0;

export async function previewStaffing(invoke: Invoke, milestone: string): Promise<StaffingPreview> {
  try {
    const snap = await invoke('schedule.snapshot', { milestone });
    const plan = planStaffed(snap.tasks, snap.edges, snap.milestoneIdx);
    if ('error' in plan) return { kind: 'plan-error', error: plan.error };
    return {
      kind: 'ok',
      staffedDays: plan.milestoneFinish,
      precedenceDays: plan.precedenceFinish,
      people: plan.people,
      step: pickBound(plan.milestoneFinish, LADDER_DAYS),
    };
  } catch (e) {
    // The reason only, never the plan: the screen shows one fixed sentence (I-1).
    console.warn('veil: staffing figure failed:', e instanceof Error ? e.message : String(e));
    return { kind: 'failed' };
  }
}

/** What the card says, one sentence per entry, in order. Words come from copy.ts only. */
export function staffingLines(p: StaffingPreview): string[] {
  switch (p.kind) {
    case 'failed':
      return [t('tx.staff.failed')];
    case 'plan-error':
      return [t('tx.bound.notsent.plan', { why: p.error })];
    case 'ok': {
      const headline =
        p.people === 0
          ? t('tx.staff.nobody', { b: p.staffedDays })
          : p.staffedDays === p.precedenceDays
            ? t('tx.staff.same', { b: p.staffedDays })
            : t('tx.staff.value', { b: p.staffedDays, a: p.precedenceDays });
      const step = p.step === 'beyond' ? t('tx.staff.step.beyond', { max: LARGEST_STEP }) : t('tx.staff.step', { step: p.step });
      const local = BOUND_CIRCUIT === 'staffed' ? t('tx.staff.local.staffed') : t('tx.staff.local');
      return [headline, step, ...(p.people === 0 ? [] : [t('tx.staff.estimate')]), local];
    }
    default: {
      const unreachable: never = p;
      return [String(unreachable)];
    }
  }
}
