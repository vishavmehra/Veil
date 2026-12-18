// Synthetic support-desk situations for the agent tests (P2-3 desk-exports): for each desk, the field names its pack asks
// about, three situations (one per pack cause) as parsed rows, and the same situations as an export file in the desk's own
// JSON format. The file path goes through the real parser; the row path is what the pack tests use. Every value is made up.
import freshdeskJson from '../../packs/freshdesk.pack.json';
import servicenowJson from '../../packs/servicenow.pack.json';
import zendeskJson from '../../packs/zendesk.pack.json';
import { validatePack } from '../../packages/core/src/agent/packs';
import type { Pack } from '../../packages/core/src/agent/packs';
import { SCHEMAS } from '../../packages/core/src/schemas';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';

export interface DeskScenarios {
  name: 'zendesk' | 'freshdesk' | 'servicenow';
  json: unknown;
  schemaId: string;
  /** Field and value names a situation sets. */
  f: { status: string; open: string; wait: string; assigned: string; age: string; group: string };
  /** The situation `cause` as a file in the desk's JSON export format. */
  file: (cause: string) => string;
}

/** A ticket in a situation: open or waiting, owned or not, this many days old, in this group. */
interface T {
  open: boolean;
  owned: boolean;
  days: number;
  group: string;
}

/** The three situations of every desk pack, as tickets. Twelve open and unowned; thirty-odd owned and old; mostly waiting. */
export const SITUATIONS: Readonly<Record<string, readonly (readonly [number, T])[]>> = {
  'cz.unowned': [[12, { open: true, owned: false, days: 3, group: 'g1' }]],
  'cz.backlog': [
    [29, { open: true, owned: true, days: 400, group: 'g1' }],
    [1, { open: true, owned: true, days: 400, group: 'g2' }],
    [1, { open: false, owned: true, days: 20, group: 'g1' }],
  ],
  'cz.waiting': [
    [3, { open: true, owned: true, days: 3, group: 'g1' }],
    [20, { open: false, owned: true, days: 3, group: 'g1' }],
  ],
};

const FILE_NOW = Date.parse('2026-12-17T10:00:00Z');
const iso = (days: number): string => new Date(FILE_NOW - days * 86_400_000).toISOString().replace('.000Z', 'Z');
const snTime = (days: number): string => iso(days).replace('T', ' ').replace('Z', '');
const tickets = (cause: string): T[] => (SITUATIONS[cause] ?? []).flatMap(([n, t]) => Array.from({ length: n }, () => t));

const zendesk = (cause: string): string =>
  JSON.stringify({
    tickets: tickets(cause).map((t, i) => ({
      id: i + 1, status: t.open ? 'open' : 'pending', created_at: iso(t.days), updated_at: iso(0), requester_id: 9000 + i,
      assignee_id: t.owned ? 4001 : null, organization_id: t.group, subject: `SYNTHETIC-PRIVATE ticket ${i}`,
    })),
  });
const freshdesk = (cause: string): string =>
  JSON.stringify(
    tickets(cause).map((t, i) => ({
      id: i + 1, status: t.open ? 2 : 3, priority: 2, source: 1, created_at: iso(t.days), updated_at: iso(0), requester_id: 8000 + i,
      responder_id: t.owned ? 3001 : null, company_id: t.group, subject: `SYNTHETIC-PRIVATE ticket ${i}`, tags: [], custom_fields: {},
    })),
  );
const servicenow = (cause: string): string =>
  JSON.stringify({
    result: tickets(cause).map((t, i) => ({
      number: `INC${String(i + 1).padStart(7, '0')}`, state: t.open ? '1' : '3', priority: '3', impact: '2', urgency: '2',
      contact_type: 'email', category: 'inquiry', caller_id: `caller${i}`, assigned_to: t.owned ? 'agent1' : '', assignment_group: t.group,
      opened_at: snTime(t.days), sys_updated_on: snTime(0), short_description: `SYNTHETIC-PRIVATE incident ${i}`,
    })),
  });

export const DESK_SCENARIOS: readonly DeskScenarios[] = [
  { name: 'zendesk', json: zendeskJson, schemaId: 'zendesk-tickets/1', file: zendesk, f: { status: 'zd_status', open: 'open', wait: 'pending', assigned: 'zd_has_assignee', age: 'zd_created_age', group: 'zd_organization' } },
  { name: 'freshdesk', json: freshdeskJson, schemaId: 'freshdesk-tickets/1', file: freshdesk, f: { status: 'fd_status', open: 'open', wait: 'pending', assigned: 'fd_has_responder', age: 'fd_created_age', group: 'fd_company' } },
  { name: 'servicenow', json: servicenowJson, schemaId: 'servicenow-incidents/1', file: servicenow, f: { status: 'sn_state', open: 'new', wait: 'on_hold', assigned: 'sn_has_assignee', age: 'sn_created_age', group: 'sn_group' } },
];

export function loadPackJson(json: unknown): Pack {
  const result = validatePack(json);
  if (!result.ok) throw new Error(`pack invalid: ${JSON.stringify(result.errors)}`);
  return result.pack;
}

export function schemaById(id: string): Schema {
  const s = SCHEMAS[id];
  if (s === undefined) throw new Error(`no schema ${id}`);
  return s;
}

/** A row with every listed field present and empty, so a situation sets only what it means. */
function blank(schema: Schema): RecordRow {
  const row: RecordRow = {};
  for (const field of schema.fields) if (!field.name.endsWith('.*')) row[field.name] = field.type.kind === 'int' ? 0 : null;
  return row;
}

const AGE = (days: number): string => (days <= 7 ? 'week' : days <= 30 ? 'month' : days <= 91 ? 'quarter' : days <= 365 ? 'year' : 'older');

/** The situation `cause` as rows, set the way the pack tests set them. */
export function scenarioRows(desk: DeskScenarios, cause: string): RecordRow[] {
  const schema = schemaById(desk.schemaId);
  const { f } = desk;
  return tickets(cause).map((t) => ({
    ...blank(schema),
    [f.status]: t.open ? f.open : f.wait,
    [f.assigned]: t.owned ? 1 : 0,
    [f.age]: AGE(t.days),
    [f.group]: t.group,
  }));
}
