// P2 Agent Gate: the labels of `jira-issues/1` and `confluence-pages/1`, and what the unchanged gate does with them.
// The label table is pinned here so that a change to a default is a visible diff (a change is a new schema id, constraints §1).
import { describe, expect, it } from 'vitest';
import { TRACKER_AGE_DAYS, TRACKER_MAX_RECORDS, TRACKER_PAGE_SIZE } from '../../packages/core/src/config';
import { decide } from '../../packages/core/src/gate/decide';
import { lookupField, withOverrides } from '../../packages/core/src/gate/schema';
import {
  CONFLUENCE_PAGES_SCHEMA,
  HAR_SCHEMA,
  JIRA_ISSUES_SCHEMA,
  LINES_SCHEMA,
  SCHEMAS,
  TRACKER_SCHEMA_IDS,
} from '../../packages/core/src/schemas';
import type { Label, Schema } from '../../packages/core/src/types/labels';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';
import type { GateDecision } from '../../packages/core/src/types/probe';

const SENDER = 'a'.repeat(32);
const account = (scope: string, budgetBits: number): LedgerAccount => ({
  partner: SENDER,
  scope,
  budgetBits,
  spentBits: 0,
  entries: [],
});
const ask = (text: string, schema: Schema = JIRA_ISSUES_SCHEMA): GateDecision =>
  decide(
    { id: 'p1', text, schemaId: schema.id, sender: SENDER, sig: '' },
    schema,
    { ticket: account('ticket:AGENT-1', 16), relationship: account('relationship', 64) },
    () => true,
  );
const label = (schema: Schema, name: string): Label | undefined => lookupField(schema, name)?.label;

describe('jira-issues/1 labels', () => {
  it('has its own id and the `lines` source (the grammar names no other record source, P-1)', () => {
    expect(JIRA_ISSUES_SCHEMA.id).toBe('jira-issues/1');
    expect(JIRA_ISSUES_SCHEMA.source).toBe('lines');
  });

  it('makes structure Public: status, priority, issue type, age buckets, comment count, assignee presence', () => {
    const pub = ['status', 'priority', 'issuetype', 'created_age', 'updated_age', 'comment_count', 'has_assignee'];
    for (const f of pub) expect(label(JIRA_ISSUES_SCHEMA, f), f).toBe('public');
  });

  it('makes the people Secret', () => {
    for (const f of ['assignee', 'reporter']) expect(label(JIRA_ISSUES_SCHEMA, f), f).toBe('secret');
  });

  it('makes the free text Sealed: summary, description, comments, labels', () => {
    for (const f of ['summary', 'description', 'comments', 'labels']) expect(label(JIRA_ISSUES_SCHEMA, f), f).toBe('sealed');
  });

  it('makes every custom field Sealed by default, whatever its id', () => {
    for (const id of ['customfield_10001', 'customfield_99999', 'customfield_1']) {
      expect(label(JIRA_ISSUES_SCHEMA, `custom.${id}`), id).toBe('sealed');
    }
  });

  it('keeps exactly these Public fields: a field added later is a new schema id', () => {
    const pub = JIRA_ISSUES_SCHEMA.fields.filter((f) => f.label === 'public').map((f) => f.name).sort();
    expect(pub).toEqual(
      ['comment_count', 'created_age', 'has_assignee', 'issuetype', 'priority', 'status', 'updated_age'].sort(),
    );
  });

  it('has no timestamp field: a Public creation time would read out every issue, and ages are buckets', () => {
    for (const f of JIRA_ISSUES_SCHEMA.fields) expect(f.type.kind, f.name).not.toBe('ms');
    expect(lookupField(JIRA_ISSUES_SCHEMA, 'start_ms')).toBeUndefined();
  });

  it('refuses names it does not know (fail closed)', () => {
    for (const f of ['key', 'email', 'password', 'fixversion', 'custom']) expect(lookupField(JIRA_ISSUES_SCHEMA, f), f).toBeUndefined();
  });

  it('shares no field name with another schema, so a probe belongs to exactly one of them', () => {
    const names = (s: Schema): Set<string> => new Set(s.fields.map((f) => f.name));
    for (const [a, b] of [
      [JIRA_ISSUES_SCHEMA, LINES_SCHEMA],
      [JIRA_ISSUES_SCHEMA, CONFLUENCE_PAGES_SCHEMA],
      [CONFLUENCE_PAGES_SCHEMA, LINES_SCHEMA],
    ] as const) {
      expect([...names(a)].filter((n) => names(b).has(n)), `${a.id} / ${b.id}`).toEqual([]);
    }
  });

  it('lists the dictionaries a probe can name', () => {
    expect(JIRA_ISSUES_SCHEMA.dictionaries.statuses).toEqual(['other', 'to_do', 'in_progress', 'done']);
    expect(JIRA_ISSUES_SCHEMA.dictionaries.issuetypes).toEqual(['other', 'bug', 'task', 'story', 'epic', 'subtask']);
    expect(JIRA_ISSUES_SCHEMA.dictionaries.priorities).toEqual(['other', 'highest', 'high', 'medium', 'low', 'lowest']);
    expect(JIRA_ISSUES_SCHEMA.dictionaries.ages).toEqual(['other', 'week', 'month', 'quarter', 'year', 'older']);
  });
});

describe('the unchanged gate over jira-issues/1 (decisions from the text and the schema only)', () => {
  it('answers a Public question free: how many in-progress bugs have sat untouched for a year', () => {
    expect(
      ask('from lines where status == "in_progress" and issuetype == "bug" and updated_age == "older" return count() in buckets [0, 1, 5, 20]'),
    ).toEqual({ kind: 'release', costBits: 0 });
  });

  it('answers a Public grouped question free: open work by priority', () => {
    expect(
      ask('from lines where status != "done" group by priority in ["highest", "high", "medium"] return count() in buckets [0, 1, 10]'),
    ).toEqual({ kind: 'release', costBits: 0 });
  });

  it('charges a Secret question: is any issue assigned to this person (1 bit)', () => {
    expect(ask('from lines where assignee == "5b10ac8d82e05b22cc7d4ef5" return exists() as bool')).toEqual({
      kind: 'release',
      costBits: 1,
    });
  });

  it('charges a bucketed count over a Secret filter by the number of buckets (2 edges is 1 bit, 4 edges is 2)', () => {
    expect(ask('from lines where reporter == "x" return count() in buckets [0, 1]')).toEqual({ kind: 'release', costBits: 1 });
    expect(ask('from lines where reporter == "x" return count() in buckets [0, 1, 5, 20]')).toEqual({ kind: 'release', costBits: 2 });
  });

  it('charges the implicit flow: a count over a Public filter that hides a Secret condition is Secret too', () => {
    const d = ask('from lines where status == "done" and not (assignee == "x") return count() in buckets [0, 1, 5]');
    expect(d).toEqual({ kind: 'release', costBits: 2 });
  });

  it('refuses a percentile or a pick over a Secret-filtered set (no declassifier)', () => {
    const d = ask('from lines where assignee == "x" return first.status as dict(statuses)');
    expect(d).toMatchObject({ kind: 'refuse', rule: 'no-declassifier' });
  });

  it.each(['summary', 'description', 'comments', 'labels', 'custom.customfield_10001'])(
    'refuses any question that depends on the Sealed field %s',
    (f) => {
      expect(ask(`from lines where ${f} == "x" return exists() as bool`)).toMatchObject({
        kind: 'refuse',
        rule: 'sealed-dependency',
      });
    },
  );

  it('refuses an unknown field and a dictionary word that is not in the dictionary', () => {
    expect(ask('from lines where key == "A-1" return exists() as bool')).toMatchObject({ kind: 'refuse', rule: 'unknown-field' });
    expect(ask('from lines where status == "blocked" return exists() as bool')).toMatchObject({ kind: 'refuse' });
  });

  it('refuses a free-text output: there is no way to return a summary', () => {
    expect(ask('from lines return first.summary')).toMatchObject({ kind: 'refuse', rule: 'no-output-shape' });
  });

  it('refuses when the ticket budget is gone, from the balance and the text only', () => {
    const d = decide(
      { id: 'p1', text: 'from lines where assignee == "x" return exists() as bool', schemaId: 'jira-issues/1', sender: SENDER, sig: '' },
      JIRA_ISSUES_SCHEMA,
      { ticket: account('ticket:AGENT-1', 0), relationship: account('relationship', 64) },
      () => true,
    );
    expect(d).toMatchObject({ kind: 'refuse', rule: 'budget-exceeded' });
  });

  it('lets the owner raise a Public field to Secret, and then the same question is charged', () => {
    const raised = withOverrides(JIRA_ISSUES_SCHEMA, { priority: 'secret' });
    expect(ask('from lines where priority == "highest" return exists() as bool', raised)).toEqual({ kind: 'release', costBits: 1 });
    expect(ask('from lines where priority == "highest" return exists() as bool')).toEqual({ kind: 'release', costBits: 0 });
  });
});

describe('confluence-pages/1 labels (schema only; nothing reads Confluence yet)', () => {
  it('has its own id and the `lines` source', () => {
    expect(CONFLUENCE_PAGES_SCHEMA.id).toBe('confluence-pages/1');
    expect(CONFLUENCE_PAGES_SCHEMA.source).toBe('lines');
  });

  it('makes type, state, age buckets and version count Public; space and author Secret; text Sealed', () => {
    for (const f of ['content_type', 'state', 'page_age', 'edit_age', 'version_count', 'has_parent']) {
      expect(label(CONFLUENCE_PAGES_SCHEMA, f), f).toBe('public');
    }
    for (const f of ['space', 'author']) expect(label(CONFLUENCE_PAGES_SCHEMA, f), f).toBe('secret');
    for (const f of ['title', 'body', 'page_labels']) expect(label(CONFLUENCE_PAGES_SCHEMA, f), f).toBe('sealed');
  });

  it('gates the same way: Public free, Secret charged, Sealed refused', () => {
    expect(ask('from lines where state == "current" return count() in buckets [0, 1, 10]', CONFLUENCE_PAGES_SCHEMA)).toEqual({ kind: 'release', costBits: 0 });
    expect(ask('from lines where author == "x" return exists() as bool', CONFLUENCE_PAGES_SCHEMA)).toEqual({ kind: 'release', costBits: 1 });
    expect(ask('from lines where title == "x" return exists() as bool', CONFLUENCE_PAGES_SCHEMA)).toMatchObject({
      kind: 'refuse',
      rule: 'sealed-dependency',
    });
  });
});

describe('SCHEMAS registry with the tracker schemas', () => {
  it('registers both tracker schemas by id, and lists them as tracker schemas (not file formats)', () => {
    expect(SCHEMAS['jira-issues/1']).toBe(JIRA_ISSUES_SCHEMA);
    expect(SCHEMAS['confluence-pages/1']).toBe(CONFLUENCE_PAGES_SCHEMA);
    expect([...TRACKER_SCHEMA_IDS].sort()).toEqual(['confluence-pages/1', 'jira-issues/1']);
    expect(TRACKER_SCHEMA_IDS).not.toContain(HAR_SCHEMA.id);
    expect(TRACKER_SCHEMA_IDS).not.toContain(LINES_SCHEMA.id);
  });
});

describe('tracker numbers (config-thresholds §8.1)', () => {
  it('has one age edge per bucket between the first and the last, strictly increasing', () => {
    expect(TRACKER_AGE_DAYS).toHaveLength(JIRA_ISSUES_SCHEMA.dictionaries.ages!.length - 2); // without 'other' and 'older'
    TRACKER_AGE_DAYS.forEach((d, i) => {
      if (i > 0) expect(d).toBeGreaterThan(TRACKER_AGE_DAYS[i - 1] ?? Infinity);
    });
  });

  it('reads at most a bounded number of records, in pages the platform accepts', () => {
    expect(TRACKER_PAGE_SIZE).toBeGreaterThanOrEqual(50);
    expect(TRACKER_PAGE_SIZE).toBeLessThanOrEqual(100);
    expect(TRACKER_MAX_RECORDS).toBeGreaterThanOrEqual(TRACKER_PAGE_SIZE);
  });
});
