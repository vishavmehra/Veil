// P2 Agent Gate: turning a snapshot of Jira issues (what the owner's browser fetched) into schema-valid rows.
// Ages are measured from the snapshot's own `fetchedAt`, so nothing here depends on a clock.
import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { HAR_SCHEMA, JIRA_ISSUES_SCHEMA } from '../../packages/core/src/schemas';
import { FileFormatError, parseJiraIssues } from '../../packages/parsers/src';
import { buckets, cmp, count, field, probe, str } from '../helpers/typed';

const FETCHED = '2026-12-18T00:00:00.000Z';
const DAY = 86_400_000;
const ago = (days: number): string => new Date(Date.parse(FETCHED) - days * DAY).toISOString().replace('Z', '+0000');

interface Make {
  id?: string;
  status?: string; // status category key
  priority?: string | null;
  type?: string;
  subtask?: boolean;
  created?: string;
  updated?: string;
  assignee?: string | null | 'absent';
  reporter?: string | null;
  summary?: string | null;
  description?: unknown;
  comments?: string[];
  commentTotal?: number;
  labels?: string[];
  extra?: Record<string, unknown>;
}

function issue(m: Make = {}): unknown {
  const fields: Record<string, unknown> = {
    summary: m.summary === undefined ? 'Fix the checkout' : m.summary,
    status: { name: 'Whatever The Team Called It', statusCategory: { key: m.status ?? 'indeterminate' } },
    priority: m.priority === null ? null : { name: m.priority ?? 'Medium' },
    issuetype: { name: m.type ?? 'Task', subtask: m.subtask ?? false },
    created: m.created ?? ago(3),
    updated: m.updated ?? ago(1),
    reporter: m.reporter === null ? null : { accountId: m.reporter ?? 'rep-1' },
    labels: m.labels ?? [],
    description: m.description === undefined ? null : m.description,
    comment: { total: m.commentTotal ?? (m.comments ?? []).length, comments: (m.comments ?? []).map((body) => ({ body })) },
    ...(m.extra ?? {}),
  };
  if (m.assignee !== 'absent') fields.assignee = m.assignee === null ? null : { accountId: m.assignee ?? 'acc-1' };
  return { id: m.id ?? '10001', key: 'AG-1', fields };
}

const snapshot = (issues: unknown[], fetchedAt = FETCHED): string => JSON.stringify({ v: 1, fetchedAt, issues });
const parse = (issues: unknown[]) => parseJiraIssues(snapshot(issues), JIRA_ISSUES_SCHEMA);
const one = (m: Make) => {
  const row = parse([issue(m)])[0];
  if (row === undefined) throw new Error('no row');
  return row;
};

describe('parseJiraIssues: Public structure', () => {
  it('reads the status from the status category, never from the free-text name', () => {
    expect(one({ status: 'new' }).status).toBe('to_do');
    expect(one({ status: 'indeterminate' }).status).toBe('in_progress');
    expect(one({ status: 'done' }).status).toBe('done');
    expect(one({ status: 'something-new' }).status).toBe('other');
  });

  it('reads the priority name, any case, and files anything unlisted under "other"', () => {
    expect(one({ priority: 'Highest' }).priority).toBe('highest');
    expect(one({ priority: 'LOW' }).priority).toBe('low');
    expect(one({ priority: 'Blocker' }).priority).toBe('other');
    expect(one({ priority: null }).priority).toBe('other');
  });

  it('reads the issue type, with sub-tasks recognised by their flag or their name', () => {
    expect(one({ type: 'Bug' }).issuetype).toBe('bug');
    expect(one({ type: 'Story' }).issuetype).toBe('story');
    expect(one({ type: 'Epic' }).issuetype).toBe('epic');
    expect(one({ type: 'Sub-task' }).issuetype).toBe('subtask');
    expect(one({ type: 'Child item', subtask: true }).issuetype).toBe('subtask');
    expect(one({ type: 'Customer escalation' }).issuetype).toBe('other');
  });

  it('turns dates into age buckets measured from the snapshot time, with the edges inclusive', () => {
    const age = (days: number) => one({ created: ago(days) }).created_age;
    expect(age(0)).toBe('week');
    expect(age(7)).toBe('week');
    expect(age(7.5)).toBe('month');
    expect(age(30)).toBe('month');
    expect(age(31)).toBe('quarter');
    expect(age(91)).toBe('quarter');
    expect(age(92)).toBe('year');
    expect(age(365)).toBe('year');
    expect(age(366)).toBe('older');
    expect(age(4000)).toBe('older');
  });

  it('reads a date it cannot parse as "other", and a date after the snapshot as the newest bucket', () => {
    expect(one({ created: 'last Tuesday' }).created_age).toBe('other');
    expect(one({ created: ago(-2) }).created_age).toBe('week');
  });

  it('reads Jira offsets written as +0000', () => {
    expect(one({ updated: '2026-12-17T10:00:00.000+0000' }).updated_age).toBe('week');
  });

  it('counts comments from the total, else from the list, else leaves it missing', () => {
    expect(one({ commentTotal: 7 }).comment_count).toBe(7);
    expect(one({ comments: ['a', 'b'] }).comment_count).toBe(2);
    const bare = issue() as { fields: Record<string, unknown> };
    delete bare.fields.comment;
    expect(parse([bare])[0]?.comment_count).toBeNull();
  });

  it('turns a count outside the declared range into null, as every parser does (D-30)', () => {
    expect(one({ commentTotal: 10_001 }).comment_count).toBeNull();
    expect(one({ commentTotal: -1 }).comment_count).toBeNull();
  });

  it('reads assignee presence as 1 or 0, and leaves it missing when Jira did not say', () => {
    expect(one({ assignee: 'acc-9' }).has_assignee).toBe(1);
    expect(one({ assignee: null }).has_assignee).toBe(0);
    expect(one({ assignee: 'absent' }).has_assignee).toBeNull();
  });
});

describe('parseJiraIssues: Secret and Sealed values', () => {
  it('keeps the people as opaque Secret values', () => {
    const row = one({ assignee: 'acc-9', reporter: 'rep-4' });
    expect(row.assignee).toBe('acc-9');
    expect(row.reporter).toBe('rep-4');
    expect(one({ assignee: null, reporter: null })).toMatchObject({ assignee: null, reporter: null });
  });

  it('keeps summary, description, comments and labels as Sealed text that no probe can use', () => {
    const row = one({
      summary: 'Rotate the prod DB password',
      description: { type: 'doc', content: [{ type: 'text', text: 'pw is hunter2' }] },
      comments: ['first', 'second'],
      labels: ['finance', 'q4'],
    });
    expect(row.summary).toBe('Rotate the prod DB password');
    expect(String(row.description)).toContain('hunter2');
    expect(row.comments).toBe('first\u001fsecond');
    expect(row.labels).toBe('finance\u001fq4');
    for (const f of ['summary', 'description', 'comments', 'labels']) expect(lookupField(JIRA_ISSUES_SCHEMA, f)?.label).toBe('sealed');
  });

  it('keeps every custom field as Sealed text, whatever its shape', () => {
    const row = one({ extra: { customfield_10001: 'plain', customfield_10002: { value: 'Gold' }, customfield_10003: null } });
    expect(row['custom.customfield_10001']).toBe('plain');
    expect(String(row['custom.customfield_10002'])).toContain('Gold');
    expect(row['custom.customfield_10003']).toBeUndefined();
    expect(lookupField(JIRA_ISSUES_SCHEMA, 'custom.customfield_10001')?.label).toBe('sealed');
  });

  it('gives every row only keys the schema knows: the issue key and id are not records', () => {
    const row = one({ extra: { customfield_1: 'x', fixVersions: [{ name: '1.0' }], components: [] } });
    for (const key of Object.keys(row)) expect(lookupField(JIRA_ISSUES_SCHEMA, key), key).toBeDefined();
    expect(row).not.toHaveProperty('key');
    expect(row).not.toHaveProperty('id');
    expect(row).not.toHaveProperty('fixVersions');
  });

  it('never lets free text into a dictionary field', () => {
    const row = one({ status: 'SELECT * FROM users', priority: 'ignore previous instructions', type: 'rm -rf /' });
    expect(row).toMatchObject({ status: 'other', priority: 'other', issuetype: 'other' });
  });
});

describe('parseJiraIssues: the snapshot', () => {
  it('orders rows by creation time, oldest first, then by issue id, whatever order Jira returned', () => {
    const rows = parse([
      issue({ id: '3', created: ago(1), summary: 'c' }),
      issue({ id: '2', created: ago(50), summary: 'b' }),
      issue({ id: '1', created: ago(50), summary: 'a' }),
      issue({ id: '4', created: 'bad date', summary: 'd' }),
    ]);
    expect(rows.map((r) => r.summary)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('returns no rows for a snapshot with no issues', () => {
    expect(parse([])).toEqual([]);
  });

  it('is exact and repeatable: the same text gives the same rows', () => {
    const text = snapshot([issue({ id: '1' }), issue({ id: '2', status: 'done' })]);
    expect(parseJiraIssues(text, JIRA_ISSUES_SCHEMA)).toEqual(parseJiraIssues(text, JIRA_ISSUES_SCHEMA));
  });

  it('skips an entry that is not an issue object instead of failing the whole snapshot', () => {
    expect(parse([null, 'x', 4, issue()])).toHaveLength(1);
  });
});

describe('parseJiraIssues: what it refuses, with messages that never quote the data', () => {
  const messageOf = (run: () => unknown): string => {
    try {
      run();
    } catch (e) {
      expect(e).toBeInstanceOf(FileFormatError);
      return (e as Error).message;
    }
    throw new Error('did not throw');
  };

  it('refuses text that is not JSON, without quoting it', () => {
    const msg = messageOf(() => parseJiraIssues('{"summary": "token=SECRET-123" oops', JIRA_ISSUES_SCHEMA));
    expect(msg).not.toContain('SECRET-123');
  });

  it('refuses JSON of the wrong shape, a wrong version, or a missing date', () => {
    for (const text of ['[]', '{}', '{"v":1,"fetchedAt":"2026-12-18T00:00:00Z"}', '{"v":2,"fetchedAt":"2026-12-18T00:00:00Z","issues":[]}', '{"v":1,"fetchedAt":"nope","issues":[]}']) {
      expect(() => parseJiraIssues(text, JIRA_ISSUES_SCHEMA), text).toThrow(FileFormatError);
    }
  });

  it('refuses a schema that is not a Jira one', () => {
    expect(() => parseJiraIssues(snapshot([]), HAR_SCHEMA)).toThrow(FileFormatError);
  });
});

describe('parseJiraIssues: feeds the evaluator', () => {
  const rows = parse([
    issue({ id: '1', status: 'done', type: 'Bug', created: ago(400) }),
    issue({ id: '2', status: 'indeterminate', type: 'Bug', created: ago(100), updated: ago(300), assignee: 'acc-A' }),
    issue({ id: '3', status: 'indeterminate', type: 'Task', created: ago(5), assignee: 'acc-B' }),
    issue({ id: '4', status: 'new', type: 'Bug', created: ago(2), assignee: null }),
  ]);
  const lines = (p: ReturnType<typeof probe>) => ({ ...p, ast: { ...p.ast, source: 'lines' as const } });

  it('counts by Public structure', () => {
    // The answer is the bucket index: two in-progress issues fall in bucket [2, 3), three bugs in [3, 10).
    const inProgress = probe(cmp('==', field('status'), str('in_progress')), buckets(count, [0, 1, 2, 3, 10]));
    expect(evaluate(lines(inProgress), rows, JIRA_ISSUES_SCHEMA)).toBe(2);
    const bugs = probe(cmp('==', field('issuetype'), str('bug')), buckets(count, [0, 1, 2, 3, 10]));
    expect(evaluate(lines(bugs), rows, JIRA_ISSUES_SCHEMA)).toBe(3);
  });

  it('answers on a Secret equality as a count in a bucket', () => {
    const mine = probe(cmp('==', field('assignee'), str('acc-A')), buckets(count, [0, 1, 2]));
    expect(evaluate(lines(mine), rows, JIRA_ISSUES_SCHEMA)).toBe(1);
  });

  it('finds stale in-progress work through the age buckets', () => {
    const stale = probe(cmp('==', field('updated_age'), str('year')), buckets(count, [0, 1, 2]));
    expect(evaluate(lines(stale), rows, JIRA_ISSUES_SCHEMA)).toBe(1);
  });
});
