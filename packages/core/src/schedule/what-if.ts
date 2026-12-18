// design-doc §12.4 (P2): the what-if ladder, supplier side. "What if task K slips, is removed, or gets a new blocker?"
// A change is applied to a COPY of the padded task and edge lists; the result is read by the planners the verified date
// already uses (plan.ts, staffing.ts) and the ladder (ladder.ts). There is no second planner and no second ladder.
//
// Nothing here is sent, committed or proved: the figures are the supplier's rehearsal on their own device (I-1, I-3).
import { LADDER_DAYS, MAX_TASK_DAYS } from '../config';
import type { Edge, Task } from '../types/schedule';
import { pickBound } from './ladder';
import type { PlanError } from './plan';
import { planStaffed } from './staffing';

/**
 * Task numbers are positions in the padded list (`Task.idx`) of the plan as it was loaded; they stay valid while a
 * scenario is built, because a task that is removed keeps its slot (inactive) and a new wait takes a slot that was free
 * to begin with.
 */
export type WhatIfChange =
  /** The task's remaining days change by `days`: whole, not 0, at most MAX_TASK_DAYS either way. Negative is early. The result stays within 0..MAX_TASK_DAYS. */
  | { kind: 'slip'; task: number; days: number }
  /** The task and every dependency on it leave the plan. What it blocked no longer waits for it (and loses any ordering it carried). */
  | { kind: 'remove'; task: number }
  /** `by` must now finish before `task` starts. */
  | { kind: 'block'; task: number; by: number }
  /** A new outside wait of `days` working days (1..MAX_TASK_DAYS), from day 0, before `task` can start. Nobody is assigned to it. */
  | { kind: 'wait'; task: number; days: number };

/** 'bad-change': a task that is not in the plan, or days that are not allowed. 'no-room': the padded lists are full. */
export type WhatIfError = PlanError | 'bad-change' | 'no-room';

/**
 * What the plan says about the milestone, both ways. Which pair a verified date is made from is BOUND_CIRCUIT (P1 item 3):
 * `parallelDays` and `step` for 'parallel', `staffedDays` and `staffedStep` for 'staffed'.
 */
export interface WhatIfFigures {
  /** Working days with tasks in parallel (plan.ts): precedence only. */
  parallelDays: number;
  /** The ladder step `parallelDays` falls in, or 'beyond' (ladder.ts). */
  step: number | 'beyond';
  /** Working days with one person on one task at a time (staffing.ts). One feasible schedule, not necessarily the shortest. */
  staffedDays: number;
  staffedStep: number | 'beyond';
  /** Distinct people on the plan. 0 means the two figures are the same. */
  people: number;
}

export interface WhatIfResult {
  before: WhatIfFigures;
  after: WhatIfFigures;
}

interface Lists {
  tasks: Task[];
  edges: Edge[];
}

const isWholeDays = (n: number, min: number): boolean => Number.isInteger(n) && n >= min && n <= MAX_TASK_DAYS;
const isActive = (tasks: readonly Task[], i: number): boolean => Number.isInteger(i) && tasks[i]?.active === 1;

/** The last slot that was free in the plan as loaded and is still free. From the end, so it never lands on a removed task's slot. */
function freeTaskSlot(origin: readonly Task[], now: readonly Task[]): number {
  for (let i = now.length - 1; i >= 0; i--) if (origin[i]?.active === 0 && now[i]?.active === 0) return i;
  return -1;
}

const freeEdgeSlot = (edges: readonly Edge[]): number => edges.findIndex((e) => e.active === 0);

function addEdge(edges: Edge[], from: number, to: number): boolean {
  if (edges.some((e) => e.active === 1 && e.from === from && e.to === to)) return true; // already there: no change
  const slot = freeEdgeSlot(edges);
  if (slot < 0) return false;
  edges[slot] = { from, to, active: 1 };
  return true;
}

function applyOne(origin: readonly Task[], now: Lists, change: WhatIfChange): WhatIfError | undefined {
  const { tasks, edges } = now;
  if (!isActive(tasks, change.task)) return 'bad-change';
  switch (change.kind) {
    case 'slip': {
      if (change.days === 0 || !isWholeDays(Math.abs(change.days), 0)) return 'bad-change';
      const t = tasks[change.task] as Task;
      tasks[change.task] = { ...t, durationDays: Math.min(MAX_TASK_DAYS, Math.max(0, t.durationDays + change.days)) };
      return undefined;
    }
    case 'remove': {
      tasks[change.task] = { idx: change.task, durationDays: 0, assignee: 0, active: 0 };
      edges.forEach((e, i) => {
        if (e.active === 1 && (e.from === change.task || e.to === change.task)) edges[i] = { from: 0, to: 0, active: 0 };
      });
      return undefined;
    }
    case 'block': {
      if (change.by === change.task || !isActive(tasks, change.by)) return 'bad-change';
      return addEdge(edges, change.by, change.task) ? undefined : 'no-room';
    }
    case 'wait': {
      if (!isWholeDays(change.days, 1)) return 'bad-change';
      const slot = freeTaskSlot(origin, tasks);
      if (slot < 0 || freeEdgeSlot(edges) < 0) return 'no-room';
      tasks[slot] = { idx: slot, durationDays: change.days, assignee: 0, active: 1 };
      return addEdge(edges, slot, change.task) ? undefined : 'no-room';
    }
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

/** The plan with the changes applied, in order. The inputs are never touched. Stops at the first change that cannot be made. */
export function applyWhatIf(
  tasks: readonly Task[],
  edges: readonly Edge[],
  changes: readonly WhatIfChange[],
): Lists | { error: WhatIfError } {
  const now: Lists = { tasks: tasks.map((t) => ({ ...t })), edges: edges.map((e) => ({ ...e })) };
  for (const change of changes) {
    const error = applyOne(tasks, now, change);
    if (error !== undefined) return { error };
  }
  return now;
}

function figuresOf(tasks: readonly Task[], edges: readonly Edge[], milestoneIdx: number): WhatIfFigures | { error: PlanError } {
  const p = planStaffed(tasks, edges, milestoneIdx);
  if ('error' in p) return p;
  return {
    parallelDays: p.precedenceFinish,
    step: pickBound(p.precedenceFinish, LADDER_DAYS),
    staffedDays: p.milestoneFinish,
    staffedStep: pickBound(p.milestoneFinish, LADDER_DAYS),
    people: p.people,
  };
}

/**
 * The milestone's figures for the plan as it is and for the plan with the changes applied. An error names what went
 * wrong in the plan or in a change (a loop, the milestone removed, a task that is not there); it never guesses.
 */
export function runWhatIf(
  tasks: readonly Task[],
  edges: readonly Edge[],
  milestoneIdx: number,
  changes: readonly WhatIfChange[],
): WhatIfResult | { error: WhatIfError } {
  const before = figuresOf(tasks, edges, milestoneIdx);
  if ('error' in before) return before;
  const changed = applyWhatIf(tasks, edges, changes);
  if ('error' in changed) return changed;
  const after = figuresOf(changed.tasks, changed.edges, milestoneIdx);
  if ('error' in after) return after;
  return { before, after };
}
