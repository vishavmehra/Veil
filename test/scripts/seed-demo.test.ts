// scripts/seed-demo.mjs: the pure parts (plan validation, request bodies, what is already there) and the whole script
// run against an in-memory Jira, including the second run (idempotency) and the paths where Jira refuses something.
// The fake models the Jira behaviour the script assumes (link direction, estimates on the create screen); whether real
// Jira behaves so is what the `// VERIFY:` markers in the script say, and what the script's own read-back checks.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LADDER_DAYS, WORKDAY_HOURS, buildGraph, pickBound, planSchedule } from '@veil/core';
import * as lib from '../../scripts/seed-demo.lib.mjs';
import { run } from '../../scripts/seed-demo.mjs';

const json = (name: string): unknown => JSON.parse(readFileSync(`demo/${name}`, 'utf8'));
const fix = lib.loadPlan(json('graph.fix.json'));
const withSlip = lib.withSlip(fix, json('graph.slip.json'));

/** The same plan as the app sees it: ids, estimates and links through core's own graph builder, planner and ladder. */
function coreStep(plan: lib.Plan): number | 'beyond' {
  const issues = plan.tasks.map((t) => ({
    key: t.id,
    remainingDays: t.hours / WORKDAY_HOURS,
    blocks: plan.links.filter((l) => l.blocker === t.id).map((l) => l.blocked),
  }));
  const graph = buildGraph(issues, plan.milestone);
  if ('error' in graph) throw new Error(graph.error);
  const planned = planSchedule(graph.tasks, graph.edges, graph.milestoneIdx);
  if ('error' in planned) throw new Error(planned.error);
  return pickBound(planned.finish[graph.milestoneIdx] ?? 0, LADDER_DAYS);
}

describe('the demo task graph', () => {
  it('has the documented size: 9 tasks, 11 links, one milestone (content.md 3.4)', () => {
    expect(fix.tasks).toHaveLength(9);
    expect(fix.links).toHaveLength(11);
    expect(fix.tasks.map((t) => t.id)).toContain(fix.milestone);
  });

  it('gives a date of 10 working days, and 14 once the database migration is added (demo-script scene 3)', () => {
    expect(lib.finishDays(fix)).toBe(9);
    expect(lib.ladderStep(lib.finishDays(fix))).toBe(10);
    expect(lib.finishDays(withSlip)).toBe(11);
    expect(lib.ladderStep(lib.finishDays(withSlip))).toBe(14);
  });

  it("agrees with core's own planner and ladder, before and after the slip", () => {
    expect(coreStep(fix)).toBe(10);
    expect(coreStep(withSlip)).toBe(14);
  });

  it('keeps the library constants in step with core', () => {
    expect([...lib.LADDER_DAYS]).toEqual([...LADDER_DAYS]);
    expect(lib.WORKDAY_HOURS).toBe(WORKDAY_HOURS);
  });

  it('uses estimates that are whole working days, so a site setting cannot change them', () => {
    for (const t of [...withSlip.tasks]) expect(t.hours % WORKDAY_HOURS).toBe(0);
  });
});

describe('plan validation', () => {
  const raw = (): Record<string, unknown> => structuredClone(json('graph.fix.json')) as Record<string, unknown>;
  const tasks = (r: Record<string, unknown>) => r.tasks as { id: string; hours: number }[];

  it('rejects a loop, a duplicate id, an unknown link end, a self link and a bad estimate', () => {
    const loop = raw();
    (loop.links as unknown[]).push({ blocker: 'release', blocked: 'reproduce' });
    expect(() => lib.loadPlan(loop)).toThrow(/loop/);

    const dup = raw();
    tasks(dup).push({ id: 'fix', hours: 8 });
    expect(() => lib.loadPlan(dup)).toThrow(/duplicate|summary/);

    const unknown = raw();
    (unknown.links as unknown[]).push({ blocker: 'nope', blocked: 'fix' });
    expect(() => lib.loadPlan(unknown)).toThrow(/unknown task/);

    const self = raw();
    (self.links as unknown[]).push({ blocker: 'fix', blocked: 'fix' });
    expect(() => lib.loadPlan(self)).toThrow(/itself/);

    const hours = raw();
    (tasks(hours)[0] as { hours: number }).hours = 0;
    expect(() => lib.loadPlan(hours)).toThrow(/hours/);

    const milestone = raw();
    milestone.milestone = 'ghost';
    expect(() => lib.loadPlan(milestone)).toThrow(/milestone/);
  });

  it('rejects a slip that names an unknown task or closes a loop', () => {
    expect(() => lib.withSlip(fix, { id: 'dm.graph.slip', task: { id: 'm', summary: 'x', hours: 8 }, blocks: ['ghost'] })).toThrow(/unknown/);
    expect(() => lib.withSlip(fix, { id: 'dm.graph.slip', task: { id: 'm', summary: 'x', hours: 8 }, blocks: [] })).toThrow(/at least one/);
  });
});

describe('arguments, site and credentials', () => {
  it('parses the flags and refuses anything else', () => {
    expect(lib.parseArgs([])).toMatchObject({ role: 'all', slip: false, dryRun: false, issueType: 'Task' });
    expect(lib.parseArgs(['--role', 'supplier', '--slip', '--dry-run', '--issue-type', 'Story'])).toMatchObject({
      role: 'supplier', slip: true, dryRun: true, issueType: 'Story',
    });
    expect(() => lib.parseArgs(['--role', 'boss'])).toThrow(/--role/);
    expect(() => lib.parseArgs(['--role'])).toThrow(/needs a value/);
    expect(() => lib.parseArgs(['--token', 'x'])).toThrow(/unknown argument/);
  });

  it('only accepts an atlassian.net host, so credentials cannot be sent anywhere else', () => {
    expect(lib.siteBase('veil-dev.atlassian.net')).toBe('https://veil-dev.atlassian.net');
    expect(lib.siteBase(' https://Veil-Partner.atlassian.net/ ')).toBe('https://veil-partner.atlassian.net');
    for (const bad of [undefined, '', 'evil.example.com', 'atlassian.net.evil.com', 'x.atlassian.net/../y', 'a b.atlassian.net', 'http://x.example']) {
      expect(() => lib.siteBase(bad)).toThrow(/JIRA_SITE/);
    }
  });

  it('builds a Basic header and needs both the email and the token', () => {
    expect(lib.authHeader('a@b.c', 't')).toBe(`Basic ${btoa('a@b.c:t')}`);
    expect(() => lib.authHeader('a@b.c', undefined)).toThrow(/JIRA_EMAIL/);
    expect(() => lib.authHeader('', 't')).toThrow(/JIRA_EMAIL/);
  });
});

describe('request bodies', () => {
  it('writes an estimate in hours and the demo labels on every issue', () => {
    const body = lib.issuePayload({ projectKey: 'NWF', issueType: 'Task', summary: 's', description: 'd', labels: ['vd-x'], hours: 24 });
    expect(body.fields).toMatchObject({
      project: { key: 'NWF' },
      issuetype: { name: 'Task' },
      labels: ['veil-demo', 'vd-x'],
      timetracking: { originalEstimate: '24h', remainingEstimate: '24h' },
    });
    expect(lib.issuePayload({ projectKey: 'DEMO', issueType: 'Task', summary: 's', description: 'd', labels: [] }).fields).not.toHaveProperty('timetracking');
  });

  it('puts the blocker in inwardIssue and the blocked issue in outwardIssue (POST body, seen on a real site)', () => {
    expect(lib.linkPayload('NWF-1', 'NWF-2')).toEqual({
      type: { name: 'Blocks' },
      inwardIssue: { key: 'NWF-1' },
      outwardIssue: { key: 'NWF-2' },
    });
  });

  it('recognises the create-screen refusal of the estimate field', () => {
    expect(lib.mentionsField({ errors: { timetracking: 'not on the screen' } }, 'timetracking')).toBe(true);
    expect(lib.mentionsField({ errorMessages: ['Field TimeTracking cannot be set'] }, 'timetracking')).toBe(true);
    expect(lib.mentionsField({ errors: { summary: 'x' } }, 'timetracking')).toBe(false);
    expect(lib.mentionsField(undefined, 'timetracking')).toBe(false);
  });
});

describe('what is already there', () => {
  const issue = (key: string, taskId: string, blockedBy: string[] = []) => {
    const task = fix.tasks.find((t) => t.id === taskId);
    return { key, labels: ['veil-demo', task?.label ?? ''], blockedBy };
  };

  it('on an empty site everything is missing', () => {
    const todo = lib.decideSeed(fix, []);
    expect(todo.create).toHaveLength(9);
    expect(todo.link).toHaveLength(11);
  });

  it('with everything in place nothing is missing, however the issues are ordered', () => {
    const keys = new Map(fix.tasks.map((t, i) => [t.id, `NWF-${i + 1}`]));
    const existing = fix.tasks
      .map((t) => issue(keys.get(t.id) as string, t.id, fix.links.filter((l) => l.blocked === t.id).map((l) => keys.get(l.blocker) as string)))
      .reverse();
    const todo = lib.decideSeed(fix, existing);
    expect(todo.create).toEqual([]);
    expect(todo.link).toEqual([]);
  });

  it('after a partial run it finishes only what is missing', () => {
    const existing = [issue('NWF-1', 'reproduce'), issue('NWF-2', 'fix', ['NWF-1'])];
    const todo = lib.decideSeed(fix, existing);
    expect(todo.create.map((t) => t.id)).not.toContain('reproduce');
    expect(todo.create.map((t) => t.id)).not.toContain('fix');
    expect(todo.create).toHaveLength(7);
    expect(todo.link).toHaveLength(10); // reproduce -> fix exists
    expect(todo.link).not.toContainEqual({ blocker: 'reproduce', blocked: 'fix' });
  });

  it('a link that points the wrong way is not counted as present', () => {
    const existing = [issue('NWF-1', 'reproduce', ['NWF-2']), issue('NWF-2', 'fix')];
    expect(lib.decideSeed(fix, existing).link).toContainEqual({ blocker: 'reproduce', blocked: 'fix' });
  });
});

// --- the whole script against an in-memory Jira ---------------------------------------------------------------------------

interface FakeOptions {
  /** Create screen carries Time tracking. Default true. */
  estimateOnCreate?: boolean;
  /** Edit screen carries Time tracking. Default true. */
  estimateOnEdit?: boolean;
  /** Behave as if the link ends were the other way round from what the script assumes. */
  reversedLinks?: boolean;
}

/** The request bodies the script sends, as far as the fake reads them. */
interface Body {
  key?: string;
  jql?: string;
  fields?: {
    project: { key: string };
    labels: string[];
    summary: string;
    timetracking?: { remainingEstimate?: string };
  };
  inwardIssue?: { key: string };
  outwardIssue?: { key: string };
}

function fakeJira(opts: FakeOptions = {}) {
  type FakeIssue = {
    key: string;
    labels: string[];
    summary: string;
    seconds: number | null;
    links: { type: { name: string }; inwardIssue?: { key: string }; outwardIssue?: { key: string } }[];
  };
  const projects = new Set<string>();
  const issues = new Map<string, FakeIssue>();
  const counters = new Map<string, number>();
  const calls: { method: string; url: string; auth: string | null }[] = [];
  const reply = (status: number, body?: unknown): Response =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const hours = (tt: { remainingEstimate?: string } | undefined): number | null => {
    const m = /^(\d+)h$/.exec(tt?.remainingEstimate ?? '');
    return m === null ? null : Number(m[1]) * 3600;
  };
  const view = (i: FakeIssue) => ({
    key: i.key,
    fields: {
      summary: i.summary,
      labels: i.labels,
      resolution: null,
      timetracking: i.seconds === null ? {} : { remainingEstimateSeconds: i.seconds },
      issuelinks: i.links,
    },
  });

  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const headers = init.headers as Record<string, string>;
    calls.push({ method, url, auth: headers.Authorization ?? null });
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Body) : undefined;
    const path = u.pathname;
    let m: RegExpExecArray | null;
    if ((m = /^\/rest\/api\/3\/project\/([A-Z]+)$/.exec(path)) !== null && method === 'GET')
      return Promise.resolve(projects.has(m[1] as string) ? reply(200, { key: m[1] }) : reply(404, { errorMessages: ['No project'] }));
    if (path === '/rest/api/3/myself') return Promise.resolve(reply(200, { accountId: 'acc-1' }));
    if (path === '/rest/api/3/project' && method === 'POST') {
      projects.add(body?.key ?? '');
      return Promise.resolve(reply(201, { key: body?.key }));
    }
    if (path === '/rest/api/3/search/jql') {
      const [, project, label] = /project = "(\w+)" AND labels = "([^"]+)"/.exec(body?.jql ?? '') ?? [];
      const found = [...issues.values()].filter((i) => i.key.startsWith(`${project}-`) && i.labels.includes(label as string));
      return Promise.resolve(reply(200, { issues: found.map(view), isLast: true }));
    }
    if (path === '/rest/api/3/issue' && method === 'POST') {
      const f = body?.fields;
      if (f === undefined) return Promise.resolve(reply(400, { errorMessages: ['no fields'] }));
      if (f.timetracking !== undefined && opts.estimateOnCreate === false)
        return Promise.resolve(reply(400, { errors: { timetracking: 'Field cannot be set. It is not on the appropriate screen.' } }));
      const project = f.project.key;
      const n = (counters.get(project) ?? 0) + 1;
      counters.set(project, n);
      const key = `${project}-${n}`;
      issues.set(key, { key, labels: f.labels, summary: f.summary, seconds: hours(f.timetracking), links: [] });
      return Promise.resolve(reply(201, { key }));
    }
    if ((m = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/.exec(path)) !== null) {
      const issue = issues.get(m[1] as string);
      if (issue === undefined) return Promise.resolve(reply(404, { errorMessages: ['No issue'] }));
      if (method === 'GET') return Promise.resolve(reply(200, view(issue)));
      if (method === 'PUT') {
        if (opts.estimateOnEdit === false) return Promise.resolve(reply(400, { errors: { timetracking: 'not on the edit screen' } }));
        issue.seconds = hours(body?.fields?.timetracking);
        return Promise.resolve(reply(204));
      }
    }
    if (path === '/rest/api/3/issueLink' && method === 'POST') {
      // Jira's meaning of the POST body (seen 2026-12-17): the inwardIssue "blocks" the outwardIssue. Read back, the blocked
      // issue lists the blocker as an `inwardIssue` entry ("is blocked by").
      const [blockerEnd, blockedEnd] = opts.reversedLinks === true ? [body?.outwardIssue, body?.inwardIssue] : [body?.inwardIssue, body?.outwardIssue];
      const blocker = issues.get(blockerEnd?.key ?? '');
      const blocked = issues.get(blockedEnd?.key ?? '');
      if (blocker === undefined || blocked === undefined) return Promise.resolve(reply(404, { errorMessages: ['No issue'] }));
      blocked.links.push({ type: { name: 'Blocks' }, inwardIssue: { key: blocker.key } });
      blocker.links.push({ type: { name: 'Blocks' }, outwardIssue: { key: blocked.key } });
      return Promise.resolve(reply(201));
    }
    return Promise.resolve(reply(500, { errorMessages: [`unexpected ${method} ${path}`] }));
  };
  return { fetch, calls, issues, projects };
}

const ENV = { JIRA_SITE: 'veil-test.atlassian.net', JIRA_EMAIL: 'tester@example.com', JIRA_API_TOKEN: 'tok-SECRET-123' };

async function seed(jira: ReturnType<typeof fakeJira>, argv: string[]) {
  const lines: string[] = [];
  const code = await run({ argv, env: ENV, fetch: jira.fetch, log: (l) => lines.push(l) });
  return { code, lines, text: lines.join('\n') };
}
const writes = (jira: ReturnType<typeof fakeJira>): string[] =>
  jira.calls.filter((c) => c.method !== 'GET' && !c.url.endsWith('/search/jql')).map((c) => `${c.method} ${new URL(c.url).pathname}`);

describe('seed-demo.mjs against an in-memory Jira', () => {
  it('builds the supplier graph, reads it back, and reports the milestone and the date', async () => {
    const jira = fakeJira();
    const { code, text } = await seed(jira, ['--role', 'supplier']);
    expect(code).toBe(0);
    expect(jira.projects).toEqual(new Set(['NWF']));
    expect(jira.issues.size).toBe(9);
    expect(writes(jira).filter((w) => w === 'POST /rest/api/3/issueLink')).toHaveLength(11);
    expect(text).toContain('read back: ok');
    expect(text).toContain('a date of 10 working days');
    expect(text).toMatch(/supplier milestone for the Schedule tab: NWF-9/);
  });

  it('is safe to run twice: the second run creates nothing and writes nothing', async () => {
    const jira = fakeJira();
    await seed(jira, ['--role', 'all']);
    const sizeAfterFirst = jira.issues.size;
    jira.calls.length = 0;
    const second = await seed(jira, ['--role', 'all']);
    expect(second.code).toBe(0);
    expect(second.text).toContain('created nothing: everything already existed');
    expect(jira.issues.size).toBe(sizeAfterFirst);
    expect(writes(jira)).toEqual([]);
  });

  it('adds the slip task and its link on a later run, and the date moves to 14', async () => {
    const jira = fakeJira();
    await seed(jira, ['--role', 'supplier']);
    jira.calls.length = 0;
    const { code, text } = await seed(jira, ['--role', 'supplier', '--slip']);
    expect(code).toBe(0);
    expect(jira.issues.size).toBe(10);
    expect(writes(jira)).toEqual(['POST /rest/api/3/issue', 'POST /rest/api/3/issueLink']);
    expect(text).toContain('a date of 14 working days');
  });

  it('creates the customer request as DEMO-1', async () => {
    const jira = fakeJira();
    const { code, text } = await seed(jira, ['--role', 'customer']);
    expect(code).toBe(0);
    expect(jira.issues.get('DEMO-1')?.summary).toBe('Users are being logged out every few minutes');
    expect(text).not.toContain('WARNING');
  });

  it('sets the estimate with an edit when the create screen does not carry it', async () => {
    const jira = fakeJira({ estimateOnCreate: false });
    const { code, text } = await seed(jira, ['--role', 'supplier']);
    expect(code).toBe(0);
    expect(text).toContain('read back: ok');
    expect(writes(jira).filter((w) => w.startsWith('PUT'))).toHaveLength(9);
  });

  it('says so, and exits 2, when no screen carries the estimate at all', async () => {
    const jira = fakeJira({ estimateOnCreate: false, estimateOnEdit: false });
    const { code, text } = await seed(jira, ['--role', 'supplier']);
    expect(code).toBe(2);
    expect(text).toContain('the estimate could not be set');
    expect(text).toContain('Time tracking');
  });

  it('notices a reversed link direction by reading the graph back', async () => {
    const jira = fakeJira({ reversedLinks: true });
    const { code, text } = await seed(jira, ['--role', 'supplier']);
    expect(code).toBe(2);
    expect(text).toContain('link direction?');
  });

  it('stops with the Jira message when a create is refused for another reason', async () => {
    const jira = fakeJira();
    const refusing = (url: string, init: RequestInit) =>
      url.endsWith('/rest/api/3/issue') && init.method === 'POST'
        ? Promise.resolve(new Response(JSON.stringify({ errors: { issuetype: 'Issue type is not valid' } }), { status: 400 }))
        : jira.fetch(url, init);
    await expect(run({ argv: ['--role', 'customer'], env: ENV, fetch: refusing, log: () => undefined })).rejects.toThrow(/issuetype: Issue type is not valid/);
  });

  it('sends the credentials only to the site named, and never prints them', async () => {
    const jira = fakeJira();
    const { text } = await seed(jira, ['--role', 'all', '--slip']);
    const auth = `Basic ${btoa(`${ENV.JIRA_EMAIL}:${ENV.JIRA_API_TOKEN}`)}`;
    expect(jira.calls.length).toBeGreaterThan(20);
    for (const c of jira.calls) {
      expect(c.url.startsWith('https://veil-test.atlassian.net/')).toBe(true);
      expect(c.auth).toBe(auth);
    }
    for (const secret of [ENV.JIRA_API_TOKEN, auth, auth.slice(6), ENV.JIRA_EMAIL]) expect(text).not.toContain(secret);
  });

  it('a dry run makes no network call and needs no credentials', async () => {
    const jira = fakeJira();
    const lines: string[] = [];
    const code = await run({ argv: ['--role', 'all', '--slip', '--dry-run'], env: {}, fetch: jira.fetch, log: (l) => lines.push(l) });
    expect(code).toBe(0);
    expect(jira.calls).toEqual([]);
    expect(lines.join('\n')).toContain('date step is 14');
  });

  it('refuses to start without credentials, before any call', async () => {
    const jira = fakeJira();
    await expect(run({ argv: [], env: { JIRA_SITE: 'x.atlassian.net' }, fetch: jira.fetch, log: () => undefined })).rejects.toThrow(/JIRA_EMAIL/);
    expect(jira.calls).toEqual([]);
  });
});
