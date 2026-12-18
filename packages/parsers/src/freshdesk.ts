// Freshdesk ticket exports to rows (P2 other support desks). Browser only: the export never leaves the owner's browser (I-1).
// Formats (Freshdesk API v2 reference and the article "How do I export my tickets from Freshdesk?", read 2026-12-18):
//   JSON  what `GET /api/v2/tickets` returns: a list of Ticket objects, with the attribute names and numeric codes of the
//         reference (status 2 to 5, priority 1 to 4, source 1, 2, 3, 7, 9, 10). `description_text` and `description` only
//         come with `include=description`; the list holds at most 30,000 tickets.
//   CSV   the export slider's file ("CSV or Excel"): the owner picks the columns, and the article does not list their
//         names. The column names below are the ones a third-party reader of Freshdesk exports uses (README of
//         aamirtechs/freshdesk-ticket-doctor), not Freshdesk's own documentation. VERIFY EXPORT against a real file.
//   Excel the first sheet of the export's .xlsx file, read as rows with the same column names as the CSV.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { type DeskSpec, type Raw, ageOf, choice, customFields, parseDesk, present, scalar, tagsOf } from './desk-rows';
import { coerceRow } from './rows';
import { isObject } from './tracker-rows';

// VERIFY EXPORT: every key of this table (see the header). Values the CSV writes as names (`Open`, `Feedback Widget`) read
// the same as the API's codes.
const CSV_COLUMNS: Readonly<Record<string, string>> = {
  'ticket id': 'id',
  subject: 'subject',
  description: 'description_text', // named in the article: "long-text fields such as Description"
  status: 'status',
  priority: 'priority',
  source: 'source',
  type: 'type',
  'requester email': 'requester_id',
  agent: 'responder_id',
  group: 'group_id',
  'created time': 'created_at',
  tags: 'tags',
};

const STATUS: Readonly<Record<string, string>> = { '2': 'open', '3': 'pending', '4': 'resolved', '5': 'closed' };
const PRIORITY: Readonly<Record<string, string>> = { '1': 'low', '2': 'medium', '3': 'high', '4': 'urgent' };
const SOURCE: Readonly<Record<string, string>> = {
  '1': 'email',
  '2': 'portal',
  '3': 'phone',
  '7': 'chat',
  '9': 'feedback_widget',
  '10': 'outbound_email',
};

function rowOf(schema: Schema, t: Raw, now: number): RecordRow {
  const d = schema.dictionaries;
  const custom = isObject(t['custom_fields']) ? Object.entries(t['custom_fields']) : [];
  return coerceRow(
    {
      fd_status: choice(d['statuses'], STATUS, t['status']),
      fd_priority: choice(d['priorities'], PRIORITY, t['priority']),
      fd_source: choice(d['sources'], SOURCE, t['source']),
      fd_created_age: ageOf(now, t['created_at']),
      fd_updated_age: ageOf(now, t['updated_at']),
      fd_has_responder: present(t, 'responder_id'),
      fd_escalated: typeof t['is_escalated'] === 'boolean' ? Number(t['is_escalated']) : undefined,
      fd_type: scalar(t['type']),
      fd_requester: scalar(t['requester_id']),
      fd_responder: scalar(t['responder_id']),
      fd_company: scalar(t['company_id']),
      fd_group: scalar(t['group_id']),
      fd_subject: scalar(t['subject']),
      fd_description: scalar(t['description_text']) ?? scalar(t['description']),
      fd_tags: tagsOf(t['tags']),
      ...customFields('fd_custom', custom),
    },
    schema,
  );
}

export const FRESHDESK: DeskSpec = {
  name: 'Freshdesk',
  schemaPrefix: 'freshdesk-tickets/',
  listKeys: ['tickets', 'results'], // VERIFY EXPORT: the reference shows a bare list; these two wrappers are not confirmed
  csvColumns: CSV_COLUMNS,
  markers: ['status', 'created_at', 'subject', 'requester_id', 'responder_id'],
  createdKey: 'created_at',
  updatedKey: 'updated_at',
  rowOf,
};

/** Parse a Freshdesk ticket export (the API's JSON list, or the CSV file) into rows against `freshdesk-tickets/1`. See `parseDesk`. */
export const parseFreshdeskTickets = (text: string, schema: Schema): RecordRow[] => parseDesk(text, schema, FRESHDESK);
