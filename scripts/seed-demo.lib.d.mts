// Types for scripts/seed-demo.lib.mjs, so the tests can import it under strict TypeScript.
export const LADDER_DAYS: readonly number[];
export const WORKDAY_HOURS: number;
export const DEFAULT_TASK_DAYS: number;
export const DEMO_LABEL: string;
export const DEFAULT_ISSUE_TYPE: string;
export const USAGE: string;

export interface Args {
  role: 'customer' | 'supplier' | 'all';
  slip: boolean;
  dryRun: boolean;
  help: boolean;
  issueType: string;
}
export interface PlanTask {
  id: string;
  summary: string;
  hours: number;
  label: string;
}
export interface PlanLink {
  blocker: string;
  blocked: string;
}
export interface Plan {
  id: string;
  project: { key: string; name: string };
  milestone: string;
  tasks: PlanTask[];
  links: PlanLink[];
}
export interface ExistingIssue {
  key: string;
  labels: string[];
  blockedBy: string[];
}
export interface IssueFacts {
  blockedBy: string[];
  remainingSeconds: number | null;
  resolved: boolean;
}

export function parseArgs(argv: readonly string[]): Args;
export function siteBase(site: string | undefined): string;
export function authHeader(email: string | undefined, token: string | undefined): string;
export function labelOf(planId: string, taskId: string): string;
export function loadPlan(raw: unknown): Plan;
export function withSlip(plan: Plan, slip: unknown): Plan;
export function finishDays(plan: Plan): number;
export function ladderStep(days: number): number | null;
export function adf(text: string): unknown;
export function projectPayload(p: { key: string; name: string; leadAccountId: string }): Record<string, unknown>;
export function estimateFields(hours: number): { timetracking: { originalEstimate: string; remainingEstimate: string } };
export function issuePayload(p: {
  projectKey: string;
  issueType: string;
  summary: string;
  description: string;
  labels: string[];
  hours?: number;
}): { fields: Record<string, unknown> };
export function linkPayload(
  blockerKey: string,
  blockedKey: string,
): { type: { name: string }; outwardIssue: { key: string }; inwardIssue: { key: string } };
export function mentionsField(json: unknown, field: string): boolean;
export function decideSeed(
  plan: Plan,
  existing: readonly ExistingIssue[],
): { create: PlanTask[]; link: PlanLink[]; keyOf: Map<string, string> };
export function appView(
  milestoneKey: string,
  facts: ReadonlyMap<string, IssueFacts>,
): { tasks: number; finishDays: number; step: number | null };
export function verifyGraph(
  plan: Plan,
  keyOf: ReadonlyMap<string, string>,
  facts: ReadonlyMap<string, IssueFacts>,
): string[];
