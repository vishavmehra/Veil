// The pure parts of scripts/seed-demo.mjs: argument parsing, plan validation, Jira request bodies, the decision about what
// already exists, and a read-back check that computes the date the way the app does. No network, no environment, no
// files, so every function here is unit-tested (test/scripts/seed-demo.test.ts).
//
// Every request body below is built from Jira Cloud REST v3 shapes. Shapes not confirmed against the official
// reference are marked `// VERIFY:` next to the call in seed-demo.mjs; the read-back check (`verifyGraph`) is what
// catches a wrong link direction or a missing estimate, whatever the cause.
import { Buffer } from 'node:buffer';

/** Same values as packages/core/src/config.ts; test/scripts/seed-demo.test.ts fails if they drift. */
export const LADDER_DAYS = [3, 5, 7, 10, 14, 21, 28, 42, 56];
export const WORKDAY_HOURS = 8;
export const DEFAULT_TASK_DAYS = 3;

/** Every issue the script creates carries this label, so it is easy to find and to remove. */
export const DEMO_LABEL = 'veil-demo';
export const DEFAULT_ISSUE_TYPE = 'Task';
const MAX_TASKS = 64;

const KEY_RE = /^[A-Z][A-Z0-9_]{1,9}$/;
const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const SITE_RE = /^[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/;
const ROLES = ['customer', 'supplier', 'all'];

export const USAGE = [
  'Usage: node scripts/seed-demo.mjs [--role customer|supplier|all] [--slip] [--dry-run] [--issue-type NAME]',
  '',
  '  --role        customer: the demo project and request. supplier: the task graph. all: both (default).',
  '  --slip        also add the "Database migration" task that moves the verified date (supplier role).',
  '  --dry-run     print what would be created and exit. No network, no credentials needed.',
  '  --issue-type  Jira issue type for every issue (default Task).',
  '',
  'Credentials come only from the environment: JIRA_SITE (for example veil-dev.atlassian.net), JIRA_EMAIL, JIRA_API_TOKEN.',
].join('\n');

export function parseArgs(argv) {
  const out = { role: 'all', slip: false, dryRun: false, help: false, issueType: DEFAULT_ISSUE_TYPE };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--slip') out.slip = true;
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--role' || arg === '--issue-type') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      i += 1;
      if (arg === '--role') {
        if (!ROLES.includes(value)) throw new Error(`--role must be one of ${ROLES.join(', ')}`);
        out.role = value;
      } else {
        out.issueType = value;
      }
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return out;
}

/** `veil-dev.atlassian.net` or `https://veil-dev.atlassian.net/` -> `https://veil-dev.atlassian.net`. Credentials are
 * only ever sent to an *.atlassian.net host, so a typo or a pasted URL cannot send them elsewhere. */
export function siteBase(site) {
  const host = String(site ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/+$/, '');
  if (!SITE_RE.test(host)) throw new Error('JIRA_SITE must be a host like your-site.atlassian.net');
  return `https://${host}`;
}

export function authHeader(email, token) {
  if (!email || !token) throw new Error('JIRA_EMAIL and JIRA_API_TOKEN must both be set');
  return `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
}

// --- plan validation -----------------------------------------------------------------------------------------------

const slug = (planId) => planId.replace(/^dm\./, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
export const labelOf = (planId, taskId) => `vd-${slug(planId)}-${taskId}`;

function assertAcyclic(tasks, links) {
  const indegree = new Map(tasks.map((t) => [t.id, 0]));
  for (const l of links) indegree.set(l.blocked, (indegree.get(l.blocked) ?? 0) + 1);
  const queue = tasks.filter((t) => indegree.get(t.id) === 0).map((t) => t.id);
  let seen = 0;
  while (queue.length > 0) {
    const id = queue.shift();
    seen += 1;
    for (const l of links) {
      if (l.blocker !== id) continue;
      indegree.set(l.blocked, indegree.get(l.blocked) - 1);
      if (indegree.get(l.blocked) === 0) queue.push(l.blocked);
    }
  }
  if (seen !== tasks.length) throw new Error('plan: the tasks block each other in a loop');
}

function checkTask(t, ids) {
  if (typeof t?.id !== 'string' || !ID_RE.test(t.id)) throw new Error('plan: a task id is missing or malformed');
  if (ids.has(t.id)) throw new Error(`plan: duplicate task id ${t.id}`);
  if (typeof t.summary !== 'string' || t.summary.trim() === '' || t.summary.length > 255)
    throw new Error(`plan: task ${t.id} needs a summary of 1 to 255 characters`);
  if (!Number.isInteger(t.hours) || t.hours < 1 || t.hours > WORKDAY_HOURS * 365)
    throw new Error(`plan: task ${t.id} needs whole hours from 1 to ${WORKDAY_HOURS * 365}`);
}

/** Validate a task-graph file (demo/graph.fix.json) and return it with each task's label added. Throws on bad data. */
export function loadPlan(raw) {
  if (typeof raw?.id !== 'string') throw new Error('plan: missing id');
  if (typeof raw.project?.key !== 'string' || !KEY_RE.test(raw.project.key) || !raw.project.name)
    throw new Error('plan: the project needs a key (2 to 10 capitals) and a name');
  if (!Array.isArray(raw.tasks) || raw.tasks.length === 0 || raw.tasks.length > MAX_TASKS)
    throw new Error(`plan: 1 to ${MAX_TASKS} tasks`);
  const ids = new Set();
  for (const t of raw.tasks) {
    checkTask(t, ids);
    ids.add(t.id);
  }
  if (!ids.has(raw.milestone)) throw new Error('plan: the milestone is not one of the tasks');
  const pairs = new Set();
  for (const l of raw.links ?? []) {
    if (!ids.has(l.blocker) || !ids.has(l.blocked)) throw new Error('plan: a link names an unknown task');
    if (l.blocker === l.blocked) throw new Error('plan: a task cannot block itself');
    const pair = `${l.blocker}>${l.blocked}`;
    if (pairs.has(pair)) throw new Error(`plan: duplicate link ${pair}`);
    pairs.add(pair);
  }
  const links = (raw.links ?? []).map((l) => ({ blocker: l.blocker, blocked: l.blocked }));
  assertAcyclic(raw.tasks, links);
  return {
    id: raw.id,
    project: { key: raw.project.key, name: raw.project.name },
    milestone: raw.milestone,
    tasks: raw.tasks.map((t) => ({ id: t.id, summary: t.summary, hours: t.hours, label: labelOf(raw.id, t.id) })),
    links,
  };
}

/** The plan plus the slip task (demo/graph.slip.json) and the links that make it block. The result is validated again. */
export function withSlip(plan, slip) {
  const task = slip?.task;
  if (typeof slip?.id !== 'string') throw new Error('slip: missing id');
  checkTask(task, new Set(plan.tasks.map((t) => t.id)));
  if (!Array.isArray(slip.blocks) || slip.blocks.length === 0) throw new Error('slip: it must block at least one task');
  const known = new Set(plan.tasks.map((t) => t.id));
  for (const id of slip.blocks) if (!known.has(id)) throw new Error(`slip: unknown task ${id}`);
  const tasks = [...plan.tasks, { id: task.id, summary: task.summary, hours: task.hours, label: labelOf(slip.id, task.id) }];
  const links = [...plan.links, ...slip.blocks.map((blocked) => ({ blocker: task.id, blocked }))];
  assertAcyclic(tasks, links);
  return { ...plan, tasks, links };
}

// --- the date the plan gives ----------------------------------------------------------------------------------------

const daysOf = (hours) => Math.ceil(hours / WORKDAY_HOURS);

/** Working days from the finish of the longest chain ending at the milestone (the app's planner does the same). */
export function finishDays(plan) {
  const blockers = new Map(plan.tasks.map((t) => [t.id, []]));
  for (const l of plan.links) blockers.get(l.blocked).push(l.blocker);
  const memo = new Map();
  const finish = (id) => {
    if (!memo.has(id)) {
      const task = plan.tasks.find((t) => t.id === id);
      memo.set(id, daysOf(task.hours) + Math.max(0, ...blockers.get(id).map(finish)));
    }
    return memo.get(id);
  };
  return finish(plan.milestone);
}

/** The smallest ladder step that covers `days`, or null when the plan is longer than the top step. */
export const ladderStep = (days) => LADDER_DAYS.find((step) => days <= step) ?? null;

// --- Jira request bodies ---------------------------------------------------------------------------------------------

export const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

export const projectPayload = ({ key, name, leadAccountId }) => ({
  key,
  name,
  description: 'Synthetic data for the Veil guided demo. Safe to delete.',
  projectTypeKey: 'software',
  projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban',
  leadAccountId,
  assigneeType: 'PROJECT_LEAD',
});

/** Estimates are in hours so they do not depend on the site's "hours per day" setting. */
export const estimateFields = (hours) => ({ timetracking: { originalEstimate: `${hours}h`, remainingEstimate: `${hours}h` } });

export function issuePayload({ projectKey, issueType, summary, description, labels, hours }) {
  return {
    fields: {
      project: { key: projectKey },
      issuetype: { name: issueType },
      summary,
      description: adf(description),
      labels: [DEMO_LABEL, ...labels],
      ...(hours === undefined ? {} : estimateFields(hours)),
    },
  };
}

/**
 * "blocker blocks blocked". In the POST /rest/api/3/issueLink body the `inwardIssue` is the one that "blocks" and the
 * `outwardIssue` the one that "is blocked by" it: the reverse of how the same link reads in an issue's `issuelinks`
 * field. Seen on veil-partner.atlassian.net on 2026-12-17: the opposite payload produced every link backwards (U-08).
 */
export const linkPayload = (blockerKey, blockedKey) => ({
  type: { name: 'Blocks' },
  inwardIssue: { key: blockerKey },
  outwardIssue: { key: blockedKey },
});

/** True when a Jira 400 body names `field` among its field errors (for example `timetracking` not on the screen). */
export const mentionsField = (json, field) =>
  Object.keys(json?.errors ?? {}).some((k) => k.toLowerCase() === field.toLowerCase()) ||
  (json?.errorMessages ?? []).some((m) => String(m).toLowerCase().includes(field.toLowerCase()));

// --- what to create ----------------------------------------------------------------------------------------------------

/**
 * `existing`: issues already in the project that carry the demo label, as `{ key, labels, blockedBy }`.
 * Returns what is missing. Running the script again with nothing missing returns empty `create` and `link`.
 * A task counts as present when an issue carries its label; a link counts as present when the blocked issue lists the
 * blocker as one of its "is blocked by" issues.
 */
export function decideSeed(plan, existing) {
  const byLabel = new Map();
  for (const issue of existing) for (const label of issue.labels) byLabel.set(label, issue);
  const keyOf = new Map();
  const create = [];
  for (const task of plan.tasks) {
    const found = byLabel.get(task.label);
    if (found === undefined) create.push(task);
    else keyOf.set(task.id, found.key);
  }
  const blockedBy = new Map(existing.map((i) => [i.key, new Set(i.blockedBy)]));
  const link = plan.links.filter((l) => {
    const blocker = keyOf.get(l.blocker);
    const blocked = keyOf.get(l.blocked);
    return !(blocker !== undefined && blocked !== undefined && blockedBy.get(blocked)?.has(blocker) === true);
  });
  return { create, link, keyOf };
}

// --- read-back ---------------------------------------------------------------------------------------------------------

/**
 * `facts`: Map of issue key -> `{ blockedBy: string[], remainingSeconds: number | null, resolved: boolean }`, read back
 * from Jira. Walks "is blocked by" links upstream from the milestone, as the app does, and returns the date it would give.
 */
export function appView(milestoneKey, facts) {
  const open = new Map();
  const queue = [milestoneKey];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const key = queue.shift();
    const f = facts.get(key);
    if (f === undefined || f.resolved) continue;
    open.set(key, f);
    for (const b of f.blockedBy) if (!seen.has(b)) { seen.add(b); queue.push(b); }
  }
  const memo = new Map();
  const finish = (key) => {
    if (!memo.has(key)) {
      const f = open.get(key);
      const own = f.remainingSeconds === null ? DEFAULT_TASK_DAYS : Math.ceil(f.remainingSeconds / (WORKDAY_HOURS * 3600));
      memo.set(key, own + Math.max(0, ...f.blockedBy.filter((b) => open.has(b)).map(finish)));
    }
    return memo.get(key);
  };
  const days = open.has(milestoneKey) ? finish(milestoneKey) : 0;
  return { tasks: open.size, finishDays: days, step: ladderStep(days) };
}

/** Compare what Jira holds with what the plan says. Returns a list of problems; empty means the app will see this plan. */
export function verifyGraph(plan, keyOf, facts) {
  const problems = [];
  for (const task of plan.tasks) {
    const key = keyOf.get(task.id);
    const f = key === undefined ? undefined : facts.get(key);
    if (f === undefined) { problems.push(`${task.id}: not found in Jira`); continue; }
    if (f.remainingSeconds !== task.hours * 3600)
      problems.push(`${key} (${task.id}): remaining estimate is ${f.remainingSeconds ?? 'missing'}, expected ${task.hours * 3600} seconds`);
    const expected = plan.links.filter((l) => l.blocked === task.id).map((l) => keyOf.get(l.blocker)).sort();
    const actual = [...f.blockedBy].sort();
    if (expected.join() !== actual.join())
      problems.push(`${key} (${task.id}): "is blocked by" is [${actual}], expected [${expected}] (link direction?)`);
  }
  const milestone = keyOf.get(plan.milestone);
  if (problems.length === 0 && milestone !== undefined) {
    const view = appView(milestone, facts);
    const wanted = ladderStep(finishDays(plan));
    if (view.step !== wanted) problems.push(`the app would give ${view.step} working days, the plan gives ${wanted}`);
  }
  return problems;
}
