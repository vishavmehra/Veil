// Synthetic support-desk exports for the parser tests (P2 other support desks). Everything here is made up: names,
// ids and text are obviously fake, and the shapes follow the vendors' public references (see the parsers' headers).
// Every text field starts with SECRET_MARK, so a test can look for it in a place it must never be.
export const SECRET_MARK = 'SYNTHETIC-PRIVATE';
export const NOW = '2026-12-17T10:00:00Z';
const DAY = 86_400_000;

/** An ISO time `days` before NOW, in the form the desks write it (no milliseconds). */
export const ago = (days: number): string => new Date(Date.parse(NOW) - days * DAY).toISOString().replace('.000Z', 'Z');

const cell = (v: string): string => (/[",\r\n;]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
export const toCsv = (header: string[], rows: string[][]): string => [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

// ---- Zendesk: the Ticket object of the API reference, wrapped as the Admin Center export wraps it ----

export const ZENDESK_TICKETS: Record<string, unknown>[] = [
  { id: 101, status: 'open', priority: 'urgent', type: 'incident', via: { channel: 'web' }, created_at: ago(3), updated_at: ago(1), requester_id: 9001, assignee_id: null, organization_id: 7001, group_id: 5001, subject: `${SECRET_MARK} printer`, description: `${SECRET_MARK} body one`, tags: ['vip', 'refund'], custom_fields: [{ id: 360001, value: `${SECRET_MARK} gold` }, { id: 360002, value: null }] },
  { id: 102, status: 'pending', priority: 'normal', type: 'question', via: { channel: 'email' }, created_at: ago(40), updated_at: ago(39), requester_id: 9002, assignee_id: 4001, organization_id: 7001, group_id: 5002, subject: `${SECRET_MARK} login`, description: `${SECRET_MARK} body two`, tags: [], custom_fields: [] },
  { id: 103, status: 'solved', priority: 'low', type: 'task', via: { channel: 'api' }, created_at: ago(200), updated_at: ago(150), requester_id: 9003, assignee_id: 4001, organization_id: null, group_id: 5002, subject: `${SECRET_MARK} export`, description: `${SECRET_MARK} body three`, tags: ['api'], custom_fields: [] },
  { id: 104, status: 'closed', priority: 'high', type: 'problem', via: { channel: 'rule' }, created_at: ago(400), updated_at: ago(380), requester_id: 9004, assignee_id: 4002, organization_id: 7002, group_id: 5001, subject: `${SECRET_MARK} old`, description: `${SECRET_MARK} body four`, tags: ['old'], custom_fields: [] },
  { id: 105, status: 'hold', priority: 'normal', type: null, via: { channel: 'brand_new_channel' }, created_at: ago(10), updated_at: ago(9), requester_id: 9005, assignee_id: 4002, organization_id: 7002, group_id: 5001, subject: `${SECRET_MARK} hold`, description: `${SECRET_MARK} body five`, tags: ['wait'], custom_fields: [] },
  { id: 106, status: 'new', priority: null, via: null, created_at: ago(0), updated_at: ago(0), requester_id: 9006, assignee_id: null, organization_id: 7001, group_id: 5002, subject: `${SECRET_MARK} fresh`, description: `${SECRET_MARK} body six`, tags: [], custom_fields: [] },
];
export const ZENDESK_NDJSON = ZENDESK_TICKETS.map((ticket) => JSON.stringify({ ticket })).join('\n') + '\n';
export const ZENDESK_WRAPPED = JSON.stringify({ tickets: ZENDESK_TICKETS });
export const ZENDESK_CSV = toCsv(
  ['ID', 'Requester', 'Requester ID', 'Requester external id', 'Requester email', 'Requester domain', 'Submitter', 'Assignee', 'Group', 'Subject', 'Tags', 'Status', 'Priority', 'Via', 'Ticket type', 'Created at', 'Updated at', 'Organization'],
  [
    ['101', 'Pat Example', '9001', '', 'pat@example.invalid', 'example.invalid', 'Pat Example', '', 'Tier 1', `${SECRET_MARK} printer, jammed`, 'vip refund', 'Open', 'Urgent', 'Web Form', 'Incident', ago(3), ago(1), 'Acme'],
    ['102', 'Sam Example', '9002', '', 'sam@example.invalid', 'example.invalid', 'Sam Example', 'Agent One', 'Tier 2', `${SECRET_MARK} "login"\nbroken`, '', 'Pending', 'Normal', 'Email', 'Question', ago(40), ago(39), 'Acme'],
  ],
);

// ---- Freshdesk: the attributes of the API reference, as GET /api/v2/tickets returns them ----

export const FRESHDESK_TICKETS: Record<string, unknown>[] = [
  { id: 201, status: 2, priority: 4, source: 1, type: 'Incident', created_at: ago(2), updated_at: ago(1), requester_id: 8001, responder_id: null, company_id: 6001, group_id: 5101, is_escalated: true, subject: `${SECRET_MARK} refund`, description_text: `${SECRET_MARK} text one`, description: `<p>${SECRET_MARK} html one</p>`, tags: ['vip'], custom_fields: { cf_region: `${SECRET_MARK} emea`, cf_empty: null } },
  { id: 202, status: 3, priority: 2, source: 7, type: null, created_at: ago(35), updated_at: ago(30), requester_id: 8002, responder_id: 3001, company_id: null, group_id: 5102, is_escalated: false, subject: `${SECRET_MARK} chat`, tags: [], custom_fields: {} },
  { id: 203, status: 4, priority: 1, source: 9, type: 'Question', created_at: ago(120), updated_at: ago(100), requester_id: 8003, responder_id: 3001, company_id: 6002, group_id: 5101, is_escalated: false, subject: `${SECRET_MARK} widget`, description: `${SECRET_MARK} only html`, tags: ['a', 'b'], custom_fields: {} },
  { id: 204, status: 5, priority: 3, source: 99, created_at: ago(500), updated_at: ago(400), requester_id: 8004, responder_id: 3002, company_id: 6002, group_id: 5101, subject: `${SECRET_MARK} ancient`, tags: [], custom_fields: {} },
  { id: 205, status: 17, priority: 2, source: 2, created_at: ago(0), updated_at: ago(0), requester_id: 8005, responder_id: null, company_id: 6001, group_id: 5102, subject: `${SECRET_MARK} custom status`, tags: [], custom_fields: {} },
];
export const FRESHDESK_JSON = JSON.stringify(FRESHDESK_TICKETS);
export const FRESHDESK_CSV = toCsv(
  ['Ticket ID', 'Subject', 'Description', 'Status', 'Priority', 'Source', 'Type', 'Requester Email', 'Agent', 'Group', 'Created time', 'Tags'],
  [
    ['201', `${SECRET_MARK} refund`, `${SECRET_MARK} text one`, 'Open', 'Urgent', 'Email', 'Incident', 'pat@example.invalid', '', 'Billing', ago(2), 'vip'],
    ['202', `${SECRET_MARK} chat`, '', 'Pending', 'Medium', 'Feedback Widget', '', 'sam@example.invalid', 'Agent One', 'Support', ago(35), ''],
  ],
);

// ---- ServiceNow: the incident columns, as the Table API returns them (strings, references as { link, value }) ----

const ref = (value: string): { link: string; value: string } => ({ link: `https://example.invalid/api/now/table/sys_user/${value}`, value });
const sn = (n: number, days: number, over: Record<string, unknown>): Record<string, unknown> => ({
  sys_id: `${n}`.padStart(32, '0'),
  number: `INC${String(n).padStart(7, '0')}`,
  state: '1',
  priority: '3',
  impact: '2',
  urgency: '2',
  contact_type: 'email',
  category: 'inquiry',
  caller_id: ref(`caller${n}`),
  assigned_to: '',
  assignment_group: ref('group1'),
  opened_at: ago(days).replace('T', ' ').replace('Z', ''),
  sys_updated_on: ago(Math.max(0, days - 1)).replace('T', ' ').replace('Z', ''),
  short_description: `${SECRET_MARK} short ${n}`,
  description: `${SECRET_MARK} long ${n}`,
  u_site: `${SECRET_MARK} site ${n}`,
  ...over,
});
export const SERVICENOW_RECORDS: Record<string, unknown>[] = [
  sn(1, 2, { state: '2', priority: '1', impact: '1', urgency: '1', assigned_to: ref('agent1'), contact_type: 'phone' }),
  sn(2, 20, { state: '3', category: 'software', contact_type: 'self-service' }),
  sn(3, 90, { state: '6', priority: '4', assigned_to: ref('agent2'), contact_type: 'virtual agent' }),
  sn(4, 700, { state: '7', priority: '5', impact: '3', urgency: '3', contact_type: 'smoke-signal' }),
  sn(5, 0, { state: '8', priority: '9', u_site: undefined }),
];
export const SERVICENOW_RESULT = JSON.stringify({ result: SERVICENOW_RECORDS });
export const SERVICENOW_RECORDS_KEY = JSON.stringify({ records: SERVICENOW_RECORDS });
/** `sysparm_display_value=true`: names instead of codes, "1 - Critical" for a priority, display names for references. */
export const SERVICENOW_DISPLAY = JSON.stringify({
  result: [
    { number: 'INC0000011', state: 'In Progress', priority: '1 - Critical', impact: '1 - High', urgency: '2 - Medium', contact_type: 'Self-service', caller_id: `${SECRET_MARK} Pat Example`, assigned_to: '', opened_at: '2026-12-15 08:00:00', short_description: `${SECRET_MARK} display` },
    { number: 'INC0000012', state: { display_value: 'Resolved', value: '6' }, priority: { display_value: '4 - Low', value: '4' }, caller_id: { display_value: `${SECRET_MARK} Sam Example`, value: 'abc' }, assigned_to: { display_value: 'Agent One', value: 'def' }, opened_at: { display_value: '2026-12-01 08:00:00', value: '2026-12-01 08:00:00' } },
  ],
});
export const SERVICENOW_CSV = toCsv(
  ['number', 'state', 'priority', 'impact', 'urgency', 'contact_type', 'category', 'caller_id', 'assigned_to', 'assignment_group', 'opened_at', 'sys_updated_on', 'short_description', 'u_site'],
  [
    ['INC0000001', '2', '1', '1', '1', 'phone', 'inquiry', 'Pat Example', '', 'Service Desk', '2026-12-15 10:00:00', '2026-12-16 10:00:00', `${SECRET_MARK} short, one`, `${SECRET_MARK} site`],
    ['INC0000002', 'On Hold', '3 - Moderate', '2 - Medium', '2 - Medium', 'Walk-in', 'software', 'Sam Example', 'Agent One', 'Service Desk', '2026-11-01 10:00:00', '2026-11-02 10:00:00', `${SECRET_MARK} short two`, ''],
  ],
);
