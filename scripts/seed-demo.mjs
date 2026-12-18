// Seed the guided demo's data on one Jira Cloud site (technical-doc §8, demo-script §8).
//
//   customer role: project DEMO and the request "Users are being logged out every few minutes" (demo/ticket.logout.json)
//   supplier role: project NWF "Northwind Fixes": 9 tasks, 11 "blocks" links, remaining estimates (demo/graph.fix.json);
//                  with --slip also the "Database migration" task that moves the verified date (demo/graph.slip.json)
//
//   JIRA_SITE=veil-partner.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=... \
//     node scripts/seed-demo.mjs --role supplier
//   node scripts/seed-demo.mjs --role all --dry-run        (prints the plan; needs no credentials and no network)
//
// Credentials are read from these three environment variables and nowhere else. They are never printed, never written
// to a file, and are only ever sent to the *.atlassian.net host named in JIRA_SITE.
// Safe to run twice: issues are found again by label (`veil-demo`, `vd-...`) and links by the blocked issue's own list.
// The script never deletes anything. To undo it, delete the project, or the issues labelled veil-demo.
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import * as lib from './seed-demo.lib.mjs';

const root = path.resolve(import.meta.dirname, '..');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, 'demo', name), 'utf8'));
const TICKET_LABEL = 'vd-ticket-logout';
const READ_FIELDS = ['summary', 'labels', 'resolution', 'timetracking', 'issuelinks'];

/** Jira error bodies carry `errorMessages` and `errors`; show those and nothing else. */
function describe(json) {
  if (json === undefined || json === null) return 'no details';
  const messages = [...(json.errorMessages ?? []), ...Object.entries(json.errors ?? {}).map(([k, v]) => `${k}: ${v}`)];
  return messages.length === 0 ? 'no details' : messages.join('; ');
}

function client(base, authorization, fetchImpl) {
  /** Returns `{ status, json }`. Throws on any status that is not 2xx or listed in `allow`. Retries 429 up to 3 times. */
  return async function call(method, pathname, body, allow = []) {
    for (let attempt = 0; ; attempt += 1) {
      const res = await fetchImpl(`${base}${pathname}`, {
        method,
        headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status === 429 && attempt < 3) {
        await sleep((Number(res.headers.get('retry-after')) || 2) * 1000);
        continue;
      }
      const text = await res.text();
      let json;
      try {
        json = text === '' ? undefined : JSON.parse(text);
      } catch {
        json = undefined;
      }
      if (res.ok || allow.includes(res.status)) return { status: res.status, json };
      throw new Error(`Jira ${method} ${pathname.split('?')[0]} answered ${res.status}: ${describe(json)}`);
    }
  };
}

/** What the app reads from one issue (src/store/platform.ts): "is blocked by" is an `inwardIssue` entry of type Blocks. */
function factsOf(key, json) {
  const f = json.fields ?? {};
  const blockedBy = [];
  for (const link of f.issuelinks ?? []) {
    if (link.type?.name === 'Blocks' && typeof link.inwardIssue?.key === 'string') blockedBy.push(link.inwardIssue.key);
  }
  const secs = f.timetracking?.remainingEstimateSeconds;
  return {
    key,
    labels: Array.isArray(f.labels) ? f.labels : [],
    blockedBy,
    remainingSeconds: typeof secs === 'number' ? secs : null,
    resolved: f.resolution !== null && f.resolution !== undefined,
  };
}

async function ensureProject(ctx, project) {
  const found = await ctx.call('GET', `/rest/api/3/project/${project.key}`, undefined, [404]);
  if (found.status === 200) {
    ctx.log(`project ${project.key}: exists, reused`);
    return;
  }
  // VERIFY: GET /rest/api/3/myself returns { accountId }; the token's user needs the Administer Jira permission to create a project.
  const me = await ctx.call('GET', '/rest/api/3/myself');
  // VERIFY: POST /rest/api/3/project with projectTypeKey "software" and this projectTemplateKey creates a project and answers 201.
  // If the site refuses, create a software project with this key by hand and run this again: it is reused.
  await ctx.call('POST', '/rest/api/3/project', lib.projectPayload({ ...project, leadAccountId: me.json.accountId }));
  ctx.report.created.push(`project ${project.key}`);
  ctx.log(`project ${project.key}: created`);
}

/** Issues in the project that carry the demo label, read the way the app reads them. */
async function readDemoIssues(ctx, projectKey) {
  const found = [];
  let token;
  do {
    // VERIFY: POST /rest/api/3/search/jql takes { jql, fields, maxResults, nextPageToken } and answers { issues, nextPageToken?, isLast }.
    const res = await ctx.call('POST', '/rest/api/3/search/jql', {
      jql: `project = "${projectKey}" AND labels = "${lib.DEMO_LABEL}" ORDER BY created ASC`,
      fields: READ_FIELDS,
      maxResults: 100,
      ...(token === undefined ? {} : { nextPageToken: token }),
    });
    for (const issue of res.json.issues ?? []) found.push(factsOf(issue.key, issue));
    token = res.json.isLast === false ? res.json.nextPageToken : undefined;
  } while (token !== undefined);
  return found;
}

/** Create one issue. Returns its key. Sets the estimate afterwards if the create screen does not carry it. */
async function createIssue(ctx, spec) {
  const payload = lib.issuePayload(spec);
  // VERIFY: POST /rest/api/3/issue answers 201 { key }, and `timetracking` is accepted on the create screen.
  const first = await ctx.call('POST', '/rest/api/3/issue', payload, [400]);
  if (first.status === 201) return first.json.key;
  if (spec.hours === undefined || !lib.mentionsField(first.json, 'timetracking'))
    throw new Error(`Jira refused the issue "${spec.summary}": ${describe(first.json)}`);
  const { timetracking, ...rest } = payload.fields;
  const second = await ctx.call('POST', '/rest/api/3/issue', { fields: rest });
  const key = second.json.key;
  // VERIFY: PUT /rest/api/3/issue/{key} with fields.timetracking sets the estimate when the edit screen carries the field.
  const set = await ctx.call('PUT', `/rest/api/3/issue/${key}`, { fields: { timetracking } }, [400]);
  if (set.status === 400) ctx.report.warnings.push(`${key}: the estimate could not be set (${describe(set.json)})`);
  return key;
}

async function seedCustomer(ctx, ticket) {
  await ensureProject(ctx, ticket.project);
  const existing = await readDemoIssues(ctx, ticket.project.key);
  const have = existing.find((i) => i.labels.includes(TICKET_LABEL));
  if (have !== undefined) {
    ctx.log(`request ${have.key}: exists, reused`);
    return;
  }
  const key = await createIssue(ctx, {
    projectKey: ticket.project.key,
    issueType: ctx.args.issueType,
    summary: ticket.summary,
    description: ticket.description,
    labels: [TICKET_LABEL],
  });
  ctx.report.created.push(`request ${key}`);
  ctx.log(`request ${key}: created "${ticket.summary}"`);
  if (key !== `${ticket.project.key}-1`)
    ctx.report.warnings.push(
      `the guided demo opens ${ticket.project.key}-1, but the request is ${key}; the demo still works, since it does not read the request from Jira`,
    );
}

async function seedSupplier(ctx, plan) {
  await ensureProject(ctx, plan.project);
  const existing = await readDemoIssues(ctx, plan.project.key);
  const todo = lib.decideSeed(plan, existing);
  const keyOf = todo.keyOf;
  for (const task of plan.tasks) {
    if (keyOf.has(task.id)) {
      ctx.log(`task ${keyOf.get(task.id)}: exists, reused (${task.summary})`);
      continue;
    }
    const key = await createIssue(ctx, {
      projectKey: plan.project.key,
      issueType: ctx.args.issueType,
      summary: task.summary,
      description: 'Synthetic task for the Veil guided demo. Not real work.',
      labels: [task.label],
      hours: task.hours,
    });
    keyOf.set(task.id, key);
    ctx.report.created.push(`task ${key}`);
    ctx.log(`task ${key}: created (${task.summary}, ${task.hours}h)`);
  }
  for (const link of todo.link) {
    const blocker = keyOf.get(link.blocker);
    const blocked = keyOf.get(link.blocked);
    // VERIFY: POST /rest/api/3/issueLink answers 201 with no body; in the body inwardIssue is the issue that "blocks" and outwardIssue the one "is blocked by" (see linkPayload).
    // The read-back below checks the direction, so a reversed link is reported, not silently kept.
    await ctx.call('POST', '/rest/api/3/issueLink', lib.linkPayload(blocker, blocked));
    ctx.report.created.push(`link ${blocker} blocks ${blocked}`);
    ctx.log(`link ${blocker} blocks ${blocked}: created`);
  }

  const facts = new Map();
  for (const key of keyOf.values()) {
    const res = await ctx.call('GET', `/rest/api/3/issue/${key}?fields=${READ_FIELDS.join(',')}`);
    facts.set(key, factsOf(key, res.json));
  }
  const problems = lib.verifyGraph(plan, keyOf, facts);
  const milestone = keyOf.get(plan.milestone);
  if (problems.length === 0) {
    const view = lib.appView(milestone, facts);
    ctx.log(`read back: ok. The app would give milestone ${milestone} a date of ${view.step} working days (longest chain ${view.finishDays}).`);
  } else {
    for (const p of problems) ctx.report.warnings.push(`read back: ${p}`);
  }
  ctx.log(`supplier milestone for the Schedule tab: ${milestone}`);
}

function printDryRun(ctx, ticket, plan) {
  const { args, log } = ctx;
  log('dry run: nothing is sent. Assuming an empty site, the script would create:');
  if (args.role !== 'supplier') {
    log(`  project ${ticket.project.key} "${ticket.project.name}"`);
    log(`  request "${ticket.summary}" (label ${TICKET_LABEL})`);
  }
  if (args.role !== 'customer') {
    log(`  project ${plan.project.key} "${plan.project.name}"`);
    for (const t of plan.tasks) log(`  task "${t.summary}" ${t.hours}h (label ${t.label})${t.id === plan.milestone ? '  <- milestone' : ''}`);
    for (const l of plan.links) log(`  link ${l.blocker} blocks ${l.blocked}`);
    const days = lib.finishDays(plan);
    log(`  the longest chain is ${days} working days, so the date step is ${lib.ladderStep(days)}`);
  }
}

/**
 * The whole script with its inputs passed in, so a test can run it against a fake Jira. Returns the exit code.
 * `env` is only read for the three credential variables; `fetch` is only ever called on the host from JIRA_SITE.
 */
export async function run({ argv, env, fetch, log, data }) {
  const args = lib.parseArgs(argv);
  if (args.help) {
    log(lib.USAGE);
    return 0;
  }
  const ticket = data?.ticket ?? readJson('ticket.logout.json');
  const base = lib.loadPlan(data?.fix ?? readJson('graph.fix.json'));
  const plan = args.slip ? lib.withSlip(base, data?.slip ?? readJson('graph.slip.json')) : base;
  const report = { created: [], warnings: [] };
  const ctx = { args, log, report, call: undefined };
  if (args.dryRun) {
    printDryRun(ctx, ticket, plan);
    return 0;
  }

  const site = lib.siteBase(env.JIRA_SITE);
  ctx.call = client(site, lib.authHeader(env.JIRA_EMAIL, env.JIRA_API_TOKEN), fetch);
  log(`site ${site}, role ${args.role}${args.slip ? ', with the slip task' : ''}`);
  if (args.role !== 'supplier') await seedCustomer(ctx, ticket);
  if (args.role !== 'customer') await seedSupplier(ctx, plan);

  log(report.created.length === 0 ? 'created nothing: everything already existed' : `created ${report.created.length} item(s)`);
  for (const w of report.warnings) log(`WARNING: ${w}`);
  if (report.warnings.length > 0) {
    log('If an estimate could not be set, add "Time tracking" to the project screens (Project settings > Screens) and run again.');
    return 2;
  }
  return 0;
}

// Run only when started from the command line, not when a test imports `run`.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({ argv: process.argv.slice(2), env: process.env, fetch: globalThis.fetch, log: console.log }).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      // The message names the Jira call and the status, never a header or a credential.
      console.error(`seed-demo failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
