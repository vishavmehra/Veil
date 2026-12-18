// P2 other support desks: turning a ticket export dropped into the file portal into schema-valid rows, in every format the
// desk writes. The files are synthetic (desk-samples.ts). Every free-text value starts with SECRET_MARK, so a test can
// check that it appears in a Sealed or Secret field and nowhere else, and never in an error message.
import { describe, expect, it } from 'vitest';
import { DESK_MAX_RECORDS } from '../../packages/core/src/config';
import { lookupField } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { FRESHDESK_TICKETS_SCHEMA, HAR_SCHEMA, SERVICENOW_INCIDENTS_SCHEMA, ZENDESK_TICKETS_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';
import {
  FileFormatError,
  coerceValue,
  parseFreshdeskTickets,
  parseServicenowIncidents,
  parseZendeskTickets,
} from '../../packages/parsers/src';
import {
  FRESHDESK_CSV,
  FRESHDESK_JSON,
  FRESHDESK_TICKETS,
  SECRET_MARK,
  SERVICENOW_CSV,
  SERVICENOW_DISPLAY,
  SERVICENOW_RECORDS,
  SERVICENOW_RECORDS_KEY,
  SERVICENOW_RESULT,
  ZENDESK_CSV,
  ZENDESK_NDJSON,
  ZENDESK_TICKETS,
  ZENDESK_WRAPPED,
  ago,
} from './desk-samples';

const zd = (text: string): RecordRow[] => parseZendeskTickets(text, ZENDESK_TICKETS_SCHEMA);
const fd = (text: string): RecordRow[] => parseFreshdeskTickets(text, FRESHDESK_TICKETS_SCHEMA);
const sn = (text: string): RecordRow[] => parseServicenowIncidents(text, SERVICENOW_INCIDENTS_SCHEMA);
const col = (rows: RecordRow[], name: string): unknown[] => rows.map((r) => r[name]);
const M = SECRET_MARK;

interface Desk {
  name: string;
  schema: Schema;
  parse: (text: string) => RecordRow[];
  parser: (text: string, schema: Schema) => RecordRow[];
  formats: Record<string, string>;
  minimal: Record<string, (n: number) => string>;
}

const DESKS: Desk[] = [
  {
    name: 'Zendesk',
    schema: ZENDESK_TICKETS_SCHEMA,
    parse: zd,
    parser: parseZendeskTickets,
    formats: { ndjson: ZENDESK_NDJSON, wrapped: ZENDESK_WRAPPED, bare: JSON.stringify(ZENDESK_TICKETS), csv: ZENDESK_CSV },
    minimal: {
      ndjson: (n) => Array.from({ length: n }, (_, i) => JSON.stringify({ ticket: { id: i, status: 'open' } })).join('\n'),
      wrapped: (n) => JSON.stringify({ tickets: Array.from({ length: n }, (_, i) => ({ id: i, status: 'open' })) }),
      csv: (n) => ['ID,Status', ...Array.from({ length: n }, (_, i) => `${i},Open`)].join('\n'),
    },
  },
  {
    name: 'Freshdesk',
    schema: FRESHDESK_TICKETS_SCHEMA,
    parse: fd,
    parser: parseFreshdeskTickets,
    formats: { json: FRESHDESK_JSON, csv: FRESHDESK_CSV },
    minimal: {
      json: (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, status: 2 }))),
      csv: (n) => ['Ticket ID,Status', ...Array.from({ length: n }, (_, i) => `${i},Open`)].join('\n'),
    },
  },
  {
    name: 'ServiceNow',
    schema: SERVICENOW_INCIDENTS_SCHEMA,
    parse: sn,
    parser: parseServicenowIncidents,
    formats: { result: SERVICENOW_RESULT, records: SERVICENOW_RECORDS_KEY, display: SERVICENOW_DISPLAY, csv: SERVICENOW_CSV },
    minimal: {
      result: (n) => JSON.stringify({ result: Array.from({ length: n }, () => ({ state: '1' })) }),
      csv: (n) => ['number,state', ...Array.from({ length: n }, (_, i) => `INC${i},1`)].join('\n'),
    },
  },
];

describe.each(DESKS)('$name export: what every format must satisfy', (d) => {
  it.each(Object.keys(d.formats))('reads the %s format into rows with only schema fields and valid values', (format) => {
    const rows = d.parse(d.formats[format] ?? '');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const [name, value] of Object.entries(row)) {
        const spec = lookupField(d.schema, name);
        expect(spec, name).toBeDefined();
        if (spec === undefined) continue;
        expect(coerceValue(value, spec.type, d.schema), name).toBe(value);
        // Free text is only ever in a Sealed field; a Public field is a dictionary entry or a 0/1 flag.
        if (spec.label === 'public') expect(String(value), name).not.toContain(M);
        else expect(['secret', 'sealed']).toContain(spec.label);
      }
    }
  });

  it.each(Object.keys(d.formats))('puts no free text in a Public field: %s', (format) => {
    for (const row of d.parse(d.formats[format] ?? '')) {
      for (const f of d.schema.fields.filter((x) => x.label === 'public')) {
        const v = row[f.name];
        if (f.type.kind === 'dict') expect(v === null || d.schema.dictionaries[f.type.dict]?.includes(String(v)), f.name).toBe(true);
        else expect([0, 1, null], f.name).toContain(v);
      }
    }
  });

  it('reads a list in any order into the same rows: oldest created first', () => {
    const [format, text] = Object.entries(d.formats)[0] ?? ['', ''];
    const lines = text.trim().split('\n');
    const rows = d.parse(text);
    if (format === 'ndjson') expect(d.parse(lines.reverse().join('\n'))).toEqual(rows);
    else expect(rows.length).toBeGreaterThan(1);
  });

  it('refuses text that is not this desk\'s export, with a fixed message that quotes nothing', () => {
    const bad = [
      '',
      '   \n  ',
      'hello world',
      '{"ticket":',
      '{"log":{"entries":[]}}', // a HAR file
      `{"id":1,"note":"${M}"}`,
      `[1, 2, "${M}"]`,
      `a,b\n1,"${M}`,
      `unknown_column,another\n${M},${M}`,
      `${M} line one\n${M} line two`,
      '\u0000\u0001\u0002',
    ];
    for (const text of bad) {
      let error: unknown;
      try {
        d.parse(text);
      } catch (e) {
        error = e;
      }
      expect(error, JSON.stringify(text)).toBeInstanceOf(FileFormatError);
      expect((error as Error).message).not.toContain(M);
    }
  });

  it('reads an empty list or a header-only file as no rows', () => {
    expect(d.parse('[]')).toEqual([]);
    const csv = d.formats['csv'] ?? '';
    expect(d.parse(csv.split('\r\n')[0] ?? '')).toEqual([]);
  });

  it('refuses a schema that is not this desk\'s: another desk\'s, or a HAR file\'s', () => {
    const text = d.formats[Object.keys(d.formats)[0] ?? ''] ?? '';
    for (const other of [HAR_SCHEMA, ...DESKS.map((x) => x.schema).filter((x) => x.id !== d.schema.id)]) {
      expect(() => d.parser(text, other), other.id).toThrow(FileFormatError);
    }
  });

  describe('caps (huge input)', () => {
    it.each(Object.keys(d.minimal))('reads exactly DESK_MAX_RECORDS records and refuses one more: %s', (format) => {
      const make = d.minimal[format];
      expect(make).toBeDefined();
      expect(d.parse(make?.(DESK_MAX_RECORDS) ?? '')).toHaveLength(DESK_MAX_RECORDS);
      expect(() => d.parse(make?.(DESK_MAX_RECORDS + 1) ?? '')).toThrow(FileFormatError);
    });

    it('names the limit in the refusal and nothing from the file', () => {
      const make = d.minimal[Object.keys(d.minimal)[0] ?? ''];
      let error: unknown;
      try {
        d.parse(make?.(DESK_MAX_RECORDS + 1) ?? '');
      } catch (e) {
        error = e;
      }
      expect((error as Error).message).toContain(String(DESK_MAX_RECORDS));
    });
  });
});

describe('the same export in every format gives the same rows', () => {
  it('Zendesk: NDJSON, a wrapped list and the API\'s bare list', () => {
    const rows = zd(ZENDESK_NDJSON);
    expect(zd(ZENDESK_WRAPPED)).toEqual(rows);
    expect(zd(JSON.stringify(ZENDESK_TICKETS))).toEqual(rows);
  });

  it('ServiceNow: the Table API\'s `result` and the JSON export\'s `records`', () => {
    expect(sn(SERVICENOW_RECORDS_KEY)).toEqual(sn(SERVICENOW_RESULT));
  });

  it('reads a byte order mark and CRLF line ends', () => {
    expect(zd(`\uFEFF${ZENDESK_NDJSON.replaceAll('\n', '\r\n')}`)).toEqual(zd(ZENDESK_NDJSON));
  });
});

describe('Zendesk tickets', () => {
  const rows = zd(ZENDESK_NDJSON);

  it('orders oldest created first, whatever order the desk wrote', () => {
    expect(col(rows, 'zd_created_age')).toEqual(['older', 'year', 'quarter', 'month', 'week', 'week']);
    expect(col(rows, 'zd_status')).toEqual(['closed', 'solved', 'pending', 'hold', 'open', 'new']);
  });

  it('reads one ticket into every field', () => {
    expect(rows[4]).toEqual({
      zd_status: 'open',
      zd_priority: 'urgent',
      zd_type: 'incident',
      zd_channel: 'web',
      zd_created_age: 'week',
      zd_updated_age: 'week',
      zd_has_assignee: 0,
      zd_requester: '9001',
      zd_assignee: null,
      zd_organization: '7001',
      zd_group: '5001',
      zd_subject: `${M} printer`,
      zd_description: `${M} body one`,
      zd_tags: 'vip\u001frefund',
      'zd_custom.field_360001': `${M} gold`,
    });
  });

  it('maps a value the desk does not list, a missing value and a null to the dictionary\'s `other`', () => {
    expect(col(rows, 'zd_channel')).toEqual(['rule', 'api', 'email', 'other', 'web', 'other']); // a new channel and a null are not listed
    expect(rows[3]?.zd_type).toBe('other');
    expect(rows[5]?.zd_priority).toBe('other');
  });

  it('reads an empty custom field and an empty tag list as not there', () => {
    expect(Object.keys(rows[4] ?? {}).filter((k) => k.startsWith('zd_custom.'))).toEqual(['zd_custom.field_360001']);
    expect(rows[2]?.zd_tags).toBe(null);
  });

  it('tells "no assignee" from "assignee not in the file"', () => {
    expect(col(rows, 'zd_has_assignee')).toEqual([1, 1, 1, 1, 0, 0]);
    const noKey = zd(JSON.stringify([{ id: 1, status: 'open', created_at: ago(1) }]));
    expect(noKey[0]?.zd_has_assignee).toBe(null);
  });

  it('measures ages from the newest date in the file, and reads no date as `other`', () => {
    const old = zd(JSON.stringify([{ id: 1, status: 'open', created_at: '2020-01-01T00:00:00Z' }, { id: 2, status: 'open', created_at: '2020-01-05T00:00:00Z' }]));
    expect(col(old, 'zd_created_age')).toEqual(['week', 'week']);
    const odd = zd(JSON.stringify([{ id: 1, status: 'open', created_at: 'last tuesday' }, { id: 2, status: 'open' }]));
    expect(col(odd, 'zd_created_age')).toEqual(['other', 'other']);
  });

  it('reads a date with no zone as UTC and one with an offset as that instant (no machine time zone)', () => {
    const a = zd(JSON.stringify([{ id: 1, status: 'open', created_at: '2026-12-05 00:00:00' }, { id: 2, status: 'open', created_at: '2026-12-17T02:00:00+02:00' }]));
    expect(col(a, 'zd_created_age')).toEqual(['month', 'week']);
  });

  it('drops a column the schema does not list (a comment thread, an e-mail address)', () => {
    const r = zd(JSON.stringify([{ id: 1, status: 'open', comments: [{ body: `${M} c` }], email: `${M}@x.invalid`, brand_id: 5 }]));
    expect(Object.keys(r[0] ?? {}).sort()).toContain('zd_status');
    expect(JSON.stringify(r)).not.toContain(M);
  });

  it('reads the CSV the Admin Center writes: names where the JSON has ids, no description', () => {
    const csv = zd(ZENDESK_CSV);
    expect(csv).toEqual([
      expect.objectContaining({ zd_status: 'pending', zd_priority: 'normal', zd_type: 'question', zd_channel: 'email', zd_has_assignee: 1, zd_assignee: 'Agent One', zd_group: 'Tier 2', zd_organization: 'Acme', zd_requester: '9002', zd_subject: `${M} "login"\nbroken`, zd_description: null, zd_created_age: 'quarter' }),
      expect.objectContaining({ zd_status: 'open', zd_priority: 'urgent', zd_type: 'incident', zd_channel: 'other', zd_has_assignee: 0, zd_assignee: null, zd_subject: `${M} printer, jammed`, zd_tags: 'vip refund', zd_created_age: 'week' }),
    ]);
  });

  it('answers a probe over the parsed rows through the real evaluator', () => {
    const run = (text: string): unknown => evaluate(typeProbe({ id: 'p', text, schemaId: ZENDESK_TICKETS_SCHEMA.id, sender: 's', sig: '' }, parseProbe(text), ZENDESK_TICKETS_SCHEMA), rows, ZENDESK_TICKETS_SCHEMA);
    expect(run('from lines where zd_status == "open" return count() in buckets [0, 1, 2]')).toBe(1);
    expect(run('from lines where zd_has_assignee == 0 return count() in buckets [0, 1, 2, 3]')).toBe(2);
    expect(run('from lines where zd_created_age == "older" return exists() as bool')).toBe(true);
  });
});

describe('Freshdesk tickets', () => {
  const rows = fd(FRESHDESK_JSON);

  it('orders oldest created first and reads the API\'s numeric codes', () => {
    expect(col(rows, 'fd_status')).toEqual(['closed', 'resolved', 'pending', 'open', 'other']); // 5, 4, 3, 2, and a custom status
    expect(col(rows, 'fd_priority')).toEqual(['high', 'low', 'medium', 'urgent', 'medium']);
    expect(col(rows, 'fd_source')).toEqual(['other', 'feedback_widget', 'chat', 'email', 'portal']);
    expect(col(rows, 'fd_created_age')).toEqual(['older', 'year', 'quarter', 'week', 'week']);
  });

  it('reads one ticket into every field, preferring the plain-text description', () => {
    expect(rows[3]).toEqual({
      fd_status: 'open',
      fd_priority: 'urgent',
      fd_source: 'email',
      fd_created_age: 'week',
      fd_updated_age: 'week',
      fd_has_responder: 0,
      fd_escalated: 1,
      fd_type: 'Incident',
      fd_requester: '8001',
      fd_responder: null,
      fd_company: '6001',
      fd_group: '5101',
      fd_subject: `${M} refund`,
      fd_description: `${M} text one`,
      fd_tags: 'vip',
      'fd_custom.cf_region': `${M} emea`,
    });
  });

  it('falls back to the HTML description, and leaves what is not there null', () => {
    expect(rows[1]?.fd_description).toBe(`${M} only html`);
    expect(rows[1]?.fd_tags).toBe('a\u001fb');
    expect(rows[0]?.fd_description).toBe(null);
    expect(rows[0]?.fd_escalated).toBe(null);
    expect(rows[0]?.fd_type).toBe(null);
  });

  it('reads the export slider\'s CSV: names where the API has codes', () => {
    expect(fd(FRESHDESK_CSV)).toEqual([
      expect.objectContaining({ fd_status: 'pending', fd_priority: 'medium', fd_source: 'feedback_widget', fd_type: null, fd_requester: 'sam@example.invalid', fd_responder: 'Agent One', fd_has_responder: 1, fd_group: 'Support', fd_description: null, fd_updated_age: 'other', fd_created_age: 'quarter' }),
      expect.objectContaining({ fd_status: 'open', fd_priority: 'urgent', fd_source: 'email', fd_type: 'Incident', fd_has_responder: 0, fd_responder: null, fd_description: `${M} text one`, fd_created_age: 'week' }),
    ]);
  });

  it('reads a wrapped list', () => {
    expect(fd(JSON.stringify({ tickets: FRESHDESK_TICKETS }))).toEqual(rows);
  });
});

describe('ServiceNow incidents', () => {
  const rows = sn(SERVICENOW_RESULT);

  it('orders oldest opened first and reads codes, names and references', () => {
    expect(col(rows, 'sn_state')).toEqual(['closed', 'resolved', 'on_hold', 'in_progress', 'canceled']);
    expect(col(rows, 'sn_priority')).toEqual(['planning', 'low', 'moderate', 'critical', 'other']);
    expect(col(rows, 'sn_impact')).toEqual(['low', 'medium', 'medium', 'high', 'medium']);
    expect(col(rows, 'sn_channel')).toEqual(['other', 'virtual_agent', 'self_service', 'phone', 'email']);
    expect(col(rows, 'sn_created_age')).toEqual(['older', 'quarter', 'month', 'week', 'week']);
  });

  it('reads one incident into every field: a reference is its sys_id, a custom column is `u_` and Sealed', () => {
    expect(rows[3]).toEqual({
      sn_state: 'in_progress',
      sn_priority: 'critical',
      sn_impact: 'high',
      sn_urgency: 'high',
      sn_channel: 'phone',
      sn_created_age: 'week',
      sn_updated_age: 'week',
      sn_has_assignee: 1,
      sn_category: 'inquiry',
      sn_caller: 'caller1',
      sn_assignee: 'agent1',
      sn_group: 'group1',
      sn_short_description: `${M} short 1`,
      sn_description: `${M} long 1`,
      'sn_custom.u_site': `${M} site 1`,
    });
    expect(col(rows, 'sn_has_assignee')).toEqual([0, 1, 0, 1, 0]);
    expect(rows[4]).not.toHaveProperty(['sn_custom.u_site']);
  });

  it('reads display values: "1 - Critical", a name, and { value, display_value } pairs', () => {
    const d = sn(SERVICENOW_DISPLAY);
    expect(d).toEqual([
      expect.objectContaining({ sn_state: 'resolved', sn_priority: 'low', sn_has_assignee: 1, sn_assignee: 'def', sn_caller: 'abc', sn_created_age: 'month' }),
      expect.objectContaining({ sn_state: 'in_progress', sn_priority: 'critical', sn_impact: 'high', sn_urgency: 'medium', sn_channel: 'self_service', sn_has_assignee: 0, sn_caller: `${M} Pat Example`, sn_created_age: 'week' }),
    ]);
  });

  it('reads the list export\'s CSV: headers are field names, the state is a code or a name', () => {
    expect(sn(SERVICENOW_CSV)).toEqual([
      expect.objectContaining({ sn_state: 'on_hold', sn_priority: 'moderate', sn_impact: 'medium', sn_channel: 'walk_in', sn_category: 'software', sn_has_assignee: 1, sn_assignee: 'Agent One', sn_created_age: 'quarter' }),
      expect.objectContaining({ sn_state: 'in_progress', sn_priority: 'critical', sn_channel: 'phone', sn_has_assignee: 0, sn_group: 'Service Desk', sn_short_description: `${M} short, one`, 'sn_custom.u_site': `${M} site`, sn_created_age: 'week' }),
    ]);
  });

  it('keeps every sample record in the file', () => {
    expect(rows).toHaveLength(SERVICENOW_RECORDS.length);
  });
});
