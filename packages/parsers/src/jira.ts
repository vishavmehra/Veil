// Jira issues to rows (P2 Agent Gate). Runs in the data owner's browser, on a snapshot that browser fetched with
// `requestJira`; the issues never leave it (invariant I-1). Every value goes through `coerceRow`, so a field the schema
// does not list is dropped and text can never sit in a dictionary field (D-30).
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { FileFormatError, coerceRow } from './rows';
import { ageBucket, byAge, entryOf, isObject, parseTime, readSnapshot, textOf } from './tracker-rows';

type Fields = Readonly<Record<string, unknown>>;

const SEP = '\u001f';
const CUSTOM = /^customfield_\d+$/;
// Jira's three status categories, not the team's own status names.
const STATUS: Readonly<Record<string, string>> = { new: 'to_do', indeterminate: 'in_progress', done: 'done' };

const get = (v: unknown, key: string): unknown => (isObject(v) ? v[key] : undefined);

const personOf = (v: unknown): string | undefined => {
  const id = get(v, 'accountId');
  return typeof id === 'string' && id !== '' ? id : undefined;
};

function issueTypeOf(schema: Schema, type: unknown): string {
  if (get(type, 'subtask') === true) return 'subtask';
  const name = get(type, 'name');
  return entryOf(schema.dictionaries['issuetypes'], typeof name === 'string' ? name.replace(/^sub-task$/i, 'subtask') : undefined);
}

/** The comment total (or the length of the list) and the comment bodies joined, from `fields.comment`. */
function commentsOf(fields: Fields): { count: number | undefined; text: string | undefined } {
  const c = fields['comment'];
  const list = get(c, 'comments');
  const bodies = Array.isArray(list) ? list.map((x) => textOf(get(x, 'body'))).filter((b): b is string => b !== undefined) : [];
  const total = get(c, 'total');
  return {
    count: typeof total === 'number' ? total : Array.isArray(list) ? list.length : undefined,
    text: bodies.length === 0 ? undefined : bodies.join(SEP),
  };
}

function hasAssignee(fields: Fields): number | undefined {
  if (!('assignee' in fields)) return undefined;
  return fields['assignee'] === null ? 0 : isObject(fields['assignee']) ? 1 : undefined;
}

function rowOf(schema: Schema, fields: Fields, now: number): RecordRow {
  const comments = commentsOf(fields);
  const labels = fields['labels'];
  const raw: Record<string, unknown> = {
    status: STATUS[String(get(get(fields['status'], 'statusCategory'), 'key'))] ?? 'other',
    priority: entryOf(schema.dictionaries['priorities'], get(fields['priority'], 'name')),
    issuetype: issueTypeOf(schema, fields['issuetype']),
    created_age: ageBucket(now, fields['created']),
    updated_age: ageBucket(now, fields['updated']),
    comment_count: comments.count,
    has_assignee: hasAssignee(fields),
    assignee: personOf(fields['assignee']),
    reporter: personOf(fields['reporter']),
    summary: typeof fields['summary'] === 'string' ? fields['summary'] : undefined,
    description: textOf(fields['description']),
    comments: comments.text,
    labels: Array.isArray(labels) && labels.length > 0 ? labels.filter((l) => typeof l === 'string').join(SEP) : undefined,
  };
  for (const [name, value] of Object.entries(fields)) {
    const text = CUSTOM.test(name) ? textOf(value) : undefined;
    if (text !== undefined) raw[`custom.${name}`] = text;
  }
  return coerceRow(raw, schema);
}

/**
 * Parse a snapshot of Jira issues (`{ v: 1, fetchedAt, issues: [...] }`, each issue as `GET /rest/api/3/search/jql` returns
 * it) into rows, oldest first. Ages are measured from `fetchedAt`, so the result needs no clock. Throws `FileFormatError`
 * (a fixed message, never the data) when the text is not a snapshot or the schema is not a Jira one.
 */
export function parseJiraIssues(text: string, schema: Schema): RecordRow[] {
  if (!schema.id.startsWith('jira-issues/')) throw new FileFormatError('Jira issues need a jira-issues schema');
  const snapshot = readSnapshot(text, 'issues');
  const found = snapshot.items.flatMap((issue) => {
    const fields = get(issue, 'fields');
    return isObject(fields)
      ? [{ row: rowOf(schema, fields, snapshot.fetchedAt), created: parseTime(fields['created']), id: Number(get(issue, 'id')) }]
      : [];
  });
  return byAge(found).map((x) => x.row);
}
