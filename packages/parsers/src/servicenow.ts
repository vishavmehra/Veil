// ServiceNow incident exports to rows (P2 other support desks). Browser only: the export never leaves the owner's browser (I-1).
// Formats (ServiceNow documentation "Exporting data", the Table API reference and the JSON Data Retrieval API, read 2026-12-18):
//   CSV   a list's Export > CSV: the headers are field names. Default encoding is Windows-1252, which the file reader
//         (`decodeText`) falls back to when the bytes are not valid UTF-8. Column labels (below) are read as well.
//   JSON  a list's Export > JSON, or `GET /api/now/table/incident`: `{"result":[...]}` (Table API) or `{"records":[...]}`
//         (the JSON web service). A choice or reference value is a plain value, or `{ "value", "display_value" }`, or a
//         reference `{ "link", "value" }`; all three are read.
//   Excel  the first sheet of an .xlsx file, whose headers are column labels (`Short description`, `Opened`), so a table of labels
//         is read beside the field names. A choice shows its label (`In Progress`, `1 - Critical`), which `choice` reads.
//   XML   a list's Export > XML, or an unload (`<unload><incident>...`): one record per element under the root, each child element
//         a field. A reference is `<caller_id display_value="...">sys_id</caller_id>`. PDF is not read.
// VERIFY EXPORT: the label table below is the standard incident list's default column labels, as remembered; not seen in a file.
// VERIFY EXPORT: the page "Exporting data" does not name the incident columns; the names below are the standard `incident`
// table's (number, state, priority, impact, urgency, contact_type, category, caller_id, assigned_to, assignment_group,
// short_description, description, opened_at, sys_updated_on), as the Table API reference and community pages use them.
// State and priority numbers (1 to 3, 6 to 8; 1 to 5) come from a third-party schema, not ServiceNow's pages; the names win.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { type DeskSpec, type Raw, ageOf, choice, customFields, parseDesk, present, scalar } from './desk-rows';
import { coerceRow } from './rows';

const LABEL_COLUMNS: Readonly<Record<string, string>> = {
  number: 'number',
  state: 'state',
  priority: 'priority',
  impact: 'impact',
  urgency: 'urgency',
  category: 'category',
  'contact type': 'contact_type',
  caller: 'caller_id',
  'assigned to': 'assigned_to',
  'assignment group': 'assignment_group',
  'short description': 'short_description',
  description: 'description',
  opened: 'opened_at',
  updated: 'sys_updated_on',
};

const STATE: Readonly<Record<string, string>> = { '1': 'new', '2': 'in_progress', '3': 'on_hold', '6': 'resolved', '7': 'closed', '8': 'canceled' };
const PRIORITY: Readonly<Record<string, string>> = { '1': 'critical', '2': 'high', '3': 'moderate', '4': 'low', '5': 'planning' };
const LEVEL: Readonly<Record<string, string>> = { '1': 'high', '2': 'medium', '3': 'low' };

function rowOf(schema: Schema, t: Raw, now: number): RecordRow {
  const d = schema.dictionaries;
  const custom = Object.entries(t).filter(([key]) => key.toLowerCase().startsWith('u_'));
  return coerceRow(
    {
      sn_state: choice(d['states'], STATE, t['state']),
      sn_priority: choice(d['priorities'], PRIORITY, t['priority']),
      sn_impact: choice(d['levels'], LEVEL, t['impact']),
      sn_urgency: choice(d['levels'], LEVEL, t['urgency']),
      sn_channel: choice(d['channels'], {}, t['contact_type']),
      sn_created_age: ageOf(now, t['opened_at']),
      sn_updated_age: ageOf(now, t['sys_updated_on']),
      sn_has_assignee: present(t, 'assigned_to'),
      sn_category: scalar(t['category']),
      sn_caller: scalar(t['caller_id']),
      sn_assignee: scalar(t['assigned_to']),
      sn_group: scalar(t['assignment_group']),
      sn_short_description: scalar(t['short_description']),
      sn_description: scalar(t['description']),
      ...customFields('sn_custom', custom),
    },
    schema,
  );
}

export const SERVICENOW: DeskSpec = {
  name: 'ServiceNow',
  schemaPrefix: 'servicenow-incidents/',
  listKeys: ['result', 'records'],
  labelColumns: LABEL_COLUMNS,
  markers: ['state', 'number', 'short_description', 'opened_at', 'caller_id'],
  createdKey: 'opened_at',
  updatedKey: 'sys_updated_on',
  rowOf,
};

/** Parse a ServiceNow incident export (CSV, XML, or JSON as the Table API or a list export writes it) into rows against `servicenow-incidents/1`. See `parseDesk`. */
export const parseServicenowIncidents = (text: string, schema: Schema): RecordRow[] => parseDesk(text, schema, SERVICENOW);
