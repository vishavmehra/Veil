// Zendesk ticket exports to rows (P2 other support desks). Browser only: the export never leaves the owner's browser (I-1).
// Formats, from the Zendesk Support article "Exporting ticket, user, or organization data from your account" (read 2026-12-18):
//   JSON  one `{"ticket":{...}}` per line (NDJSON), or the same objects wrapped as `{"tickets":[...]}`; also what
//         `GET /api/v2/tickets` returns. Field names are those of the Ticket object in the API reference.
//   CSV   tickets only, with the article's column names; it has no description and no comments.
//   XML   the legacy Full XML export, capped at about 200,000 tickets, which leaves out custom ticket fields. Read as one
//         record per element under the root, each child element a field (`created-at` is read as `created_at`). The article
//         names no element; the id elements below are the numeric ids of Zendesk's legacy API. VERIFY EXPORT against a real file.
// Comments are not read: the article does not say how a JSON export holds them, and `coerceRow` would drop them anyway.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { type DeskSpec, type Raw, ageOf, choice, customFields, parseDesk, present, scalar, tagsOf } from './desk-rows';
import { coerceRow } from './rows';
import { isObject } from './tracker-rows';

// CSV column (lower-cased) -> the Ticket object's key. The CSV names an assignee, a group and an organisation by name,
// where JSON gives an id; either is only compared for equality, as a Secret value, so the two are stored the same way.
const CSV_COLUMNS: Readonly<Record<string, string>> = {
  id: 'id',
  status: 'status',
  priority: 'priority',
  'ticket type': 'type', // VERIFY EXPORT: the article lists the column; its values (`Incident`, ...) were not seen
  via: 'via', // VERIFY EXPORT: the values of this column were not seen; a value that is not a channel name reads as `other`
  'created at': 'created_at', // VERIFY EXPORT: the date format of the CSV was not seen; only ISO-like dates are read
  'updated at': 'updated_at',
  'requester id': 'requester_id',
  assignee: 'assignee_id',
  group: 'group_id',
  organization: 'organization_id',
  subject: 'subject',
  tags: 'tags',
};

// VERIFY EXPORT: the legacy XML writes status, priority and type as numeric ids (`status-id`), where the JSON of the current API
// writes a name. These tables are the legacy API's ids as remembered, not seen in a file; an id not listed reads as `other`.
// `via-id` is not mapped at all: a wrong channel in a Public field is worse than `other`.
const XML_FIELDS: NonNullable<DeskSpec['xmlFields']> = {
  status_id: { key: 'status', codes: { '0': 'new', '1': 'open', '2': 'pending', '3': 'solved', '4': 'closed', '6': 'hold' } },
  priority_id: { key: 'priority', codes: { '1': 'low', '2': 'normal', '3': 'high', '4': 'urgent' } },
  ticket_type_id: { key: 'type', codes: { '1': 'question', '2': 'incident', '3': 'problem', '4': 'task' } },
  current_tags: { key: 'tags' },
};

const channelOf = (via: unknown): unknown => (isObject(via) ? via['channel'] : via);

function customOf(v: unknown): Record<string, string> {
  const list = Array.isArray(v) ? v : [];
  return customFields('zd_custom', list.flatMap((c) => (isObject(c) ? [[`field_${scalar(c['id']) ?? ''}`, c['value']] as const] : [])));
}

function rowOf(schema: Schema, t: Raw, now: number): RecordRow {
  const d = schema.dictionaries;
  return coerceRow(
    {
      zd_status: choice(d['statuses'], {}, t['status']),
      zd_priority: choice(d['priorities'], {}, t['priority']),
      zd_type: choice(d['types'], {}, t['type']),
      zd_channel: choice(d['channels'], {}, channelOf(t['via'])),
      zd_created_age: ageOf(now, t['created_at']),
      zd_updated_age: ageOf(now, t['updated_at']),
      zd_has_assignee: present(t, 'assignee_id'),
      zd_requester: scalar(t['requester_id']),
      zd_assignee: scalar(t['assignee_id']),
      zd_organization: scalar(t['organization_id']),
      zd_group: scalar(t['group_id']),
      zd_subject: scalar(t['subject']),
      zd_description: scalar(t['description']),
      zd_tags: tagsOf(t['tags']),
      ...customOf(t['custom_fields']),
    },
    schema,
  );
}

export const ZENDESK: DeskSpec = {
  name: 'Zendesk',
  schemaPrefix: 'zendesk-tickets/',
  listKeys: ['tickets'],
  unwrapKey: 'ticket',
  csvColumns: CSV_COLUMNS,
  xmlFields: XML_FIELDS,
  markers: ['status', 'created_at', 'updated_at', 'subject', 'requester_id'],
  createdKey: 'created_at',
  updatedKey: 'updated_at',
  rowOf,
};

/** Parse a Zendesk ticket export (JSON, NDJSON, CSV or XML) into rows against `zendesk-tickets/1`. See `parseDesk`. */
export const parseZendeskTickets = (text: string, schema: Schema): RecordRow[] => parseDesk(text, schema, ZENDESK);
