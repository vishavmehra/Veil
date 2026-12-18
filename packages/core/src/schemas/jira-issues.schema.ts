// Schema data for a company's own Jira issues (P2 Agent Gate, docs/plans/p2-agent-gate.md §4.3). Pure data.
// A label default is never lowered in place: a change is a new schema id (constraints §1, §4).
import type { Schema } from '../types/labels';
import { AGE_DICTIONARY } from './tracker';

// The probe grammar is closed (P-1) and names two record sources, `requests` and `lines`. An issue is a `lines` record:
// `Schema.source` is only compared with the probe's `from` word. Field names are disjoint from `lines/1` on purpose,
// so a probe can be told apart by its field names (`deriveAuto`).
// There is no `start_ms`: a Public millisecond creation time would let a counterparty read out every issue's date with
// free count probes. Ages are Public buckets instead. Without a start time `after`/`before` never match, and
// `first`/`last` follow the snapshot's fixed order (oldest created first).
export const JIRA_ISSUES_SCHEMA: Schema = {
  id: 'jira-issues/1',
  source: 'lines',
  fields: [
    // Structure: what an agent needs to judge the state of the work.
    { name: 'status', type: { kind: 'dict', dict: 'statuses' }, label: 'public' },
    { name: 'priority', type: { kind: 'dict', dict: 'priorities' }, label: 'public' },
    { name: 'issuetype', type: { kind: 'dict', dict: 'issuetypes' }, label: 'public' },
    { name: 'created_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'updated_age', type: { kind: 'dict', dict: 'ages' }, label: 'public' },
    { name: 'comment_count', type: { kind: 'int', min: 0, max: 10_000 }, label: 'public' },
    // Presence is Public, the value is not (probe-language §2.3).
    { name: 'has_assignee', type: { kind: 'int', min: 0, max: 1 }, label: 'public' },
    // People: equality and bucketed counts only, and each question is charged.
    { name: 'assignee', type: { kind: 'opaque' }, label: 'secret' },
    { name: 'reporter', type: { kind: 'opaque' }, label: 'secret' },
    // Text written by people, often by third parties: never in an answer.
    { name: 'summary', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'description', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'comments', type: { kind: 'opaque' }, label: 'sealed' },
    { name: 'labels', type: { kind: 'opaque' }, label: 'sealed' },
    // Any custom field: unknown content fails closed.
    { name: 'custom.*', type: { kind: 'opaque' }, label: 'sealed' },
  ],
  dictionaries: {
    // From Jira's status category (new, indeterminate, done), not the free-text status name.
    statuses: ['other', 'to_do', 'in_progress', 'done'],
    priorities: ['other', 'highest', 'high', 'medium', 'low', 'lowest'],
    issuetypes: ['other', 'bug', 'task', 'story', 'epic', 'subtask'],
    ages: [...AGE_DICTIONARY],
  },
};
