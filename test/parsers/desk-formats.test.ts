// P2-3 desk-exports: the XML and Excel formats of the support-desk parsers. The rule for both is the same: a file in the new
// format that holds the same tickets gives the same rows as the JSON or CSV path; the caps, the refusals and the attacks
// are those of the other formats, and no refusal quotes the file.
import { describe, expect, it } from 'vitest';
import { DESK_MAX_RECORDS } from '../../packages/core/src/config';
import { lookupField } from '../../packages/core/src/gate/schema';
import { FRESHDESK_TICKETS_SCHEMA, SERVICENOW_INCIDENTS_SCHEMA, ZENDESK_TICKETS_SCHEMA } from '../../packages/core/src/schemas';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';
import {
  FileFormatError,
  isDeskSchema,
  parseDeskTable,
  parseFreshdeskTickets,
  parseServicenowIncidents,
  parseZendeskTickets,
  readXlsxRows,
} from '../../packages/parsers/src';
import { readCsv } from '../../packages/parsers/src/csv';
import {
  FRESHDESK_CSV,
  SECRET_MARK,
  SERVICENOW_CSV,
  SERVICENOW_RESULT,
  SERVICENOW_RECORDS,
  ZENDESK_CSV,
  ZENDESK_NDJSON,
  ZENDESK_TICKETS,
} from './desk-samples';
import { type Cell, makeXlsx } from './xlsx-fixture';

const M = SECRET_MARK;
const zd = (t: string): RecordRow[] => parseZendeskTickets(t, ZENDESK_TICKETS_SCHEMA);
const sn = (t: string): RecordRow[] => parseServicenowIncidents(t, SERVICENOW_INCIDENTS_SCHEMA);
const fd = (t: string): RecordRow[] => parseFreshdeskTickets(t, FRESHDESK_TICKETS_SCHEMA);

// ---- a tiny writer of the XML a desk writes: names as elements, a list as `type="array"`, a reference with its label ----

const esc = (s: string): string => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const singular = (k: string): string => k.replace(/ies$/, 'y').replace(/s$/, '');
function el(name: string, v: unknown): string {
  if (v === null) return `<${name} nil="true"/>`;
  if (Array.isArray(v)) return `<${name} type="array">${v.map((x) => el(singular(name), x)).join('')}</${name}>`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('link' in o && 'value' in o) return `<${name} link="${esc(String(o['link']))}" display_value="Display Name">${esc(String(o['value']))}</${name}>`;
    return `<${name}>${Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => el(k, x)).join('')}</${name}>`;
  }
  return `<${name}>${esc(String(v))}</${name}>`;
}
const zendeskXml = (tickets: unknown[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<tickets type="array">\n${tickets.map((t) => el('ticket', t)).join('\n')}\n</tickets>\n`;
const servicenowXml = (records: unknown[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<unload unload_date="2026-12-17 10:00:00">\n${records.map((r) => el('incident', r)).join('\n')}\n</unload>\n`;

describe('XML: the same tickets give the same rows as the JSON path', () => {
  it('Zendesk: the Ticket object written as elements', () => {
    expect(zd(zendeskXml(ZENDESK_TICKETS))).toEqual(zd(ZENDESK_NDJSON));
  });

  it('Zendesk: a legacy file that writes numeric ids (`status-id`, `priority-id`, `ticket-type-id`) and hyphenated names', () => {
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?><tickets type="array">` +
      `<ticket><nice-id>1</nice-id><status-id type="integer">1</status-id><priority-id type="integer">4</priority-id><ticket-type-id type="integer">2</ticket-type-id>` +
      `<created-at type="datetime">2026-12-16T10:00:00Z</created-at><updated-at type="datetime">2026-12-16T11:00:00Z</updated-at>` +
      `<requester-id type="integer">9001</requester-id><assignee-id nil="true"/><subject>${M} one</subject><current-tags>vip refund</current-tags></ticket>` +
      `<ticket><status-id>3</status-id><priority-id>2</priority-id><ticket-type-id>9</ticket-type-id><created-at>2026-12-01T10:00:00Z</created-at>` +
      `<updated-at>2026-12-02T10:00:00Z</updated-at><requester-id>9002</requester-id><assignee-id>4001</assignee-id><subject>${M} two</subject></ticket>` +
      `</tickets>`;
    const rows = zd(xml);
    expect(rows).toHaveLength(2);
    const [old, recent] = rows;
    expect(old).toMatchObject({ zd_status: 'solved', zd_priority: 'normal', zd_type: 'other', zd_has_assignee: 1 });
    expect(recent).toMatchObject({ zd_status: 'open', zd_priority: 'urgent', zd_type: 'incident', zd_has_assignee: 0 });
    expect(recent?.['zd_subject']).toBe(`${M} one`);
    expect(recent?.['zd_tags']).toBe('vip refund');
  });

  it('ServiceNow: an unload with references that carry a display_value', () => {
    expect(sn(servicenowXml(SERVICENOW_RECORDS))).toEqual(sn(SERVICENOW_RESULT));
  });

  it('ServiceNow: a root that holds only leaves is one record', () => {
    const rows = sn(`<incident><number>INC1</number><state>2</state><opened_at>2026-12-15 10:00:00</opened_at><short_description>${M} one</short_description></incident>`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sn_state: 'in_progress', sn_short_description: `${M} one` });
  });

  it('keeps a text with markup characters as text and puts it only in a Sealed field', () => {
    const text = `${M} <b>"x"</b> & more`;
    const rows = zd(zendeskXml([{ id: 1, status: 'open', subject: text, created_at: '2026-12-16T10:00:00Z', updated_at: '2026-12-16T10:00:00Z', requester_id: 1 }]));
    expect(rows[0]?.['zd_subject']).toBe(text);
    expect(lookupField(ZENDESK_TICKETS_SCHEMA, 'zd_subject')?.label).toBe('sealed');
  });

  it('an empty list is no rows', () => {
    expect(zd('<tickets type="array"></tickets>')).toEqual([]);
    expect(sn('<unload/>')).toEqual([]);
  });
});

describe('XML: refusals and caps', () => {
  const DESKS: [string, (t: string) => RecordRow[], string, string][] = [
    ['Zendesk', zd, 'ticket', 'status'],
    ['ServiceNow', sn, 'incident', 'state'],
  ];
  describe.each(DESKS)('%s', (_name, parse, record, field) => {
    it('refuses XML that is not this desk\'s export, quoting nothing', () => {
      for (const text of [
        `<?xml version="1.0"?><other><row><a>${M}</a></row></other>`,
        `<log><entry><host>${M}</host></entry></log>`,
        `<${record}s><x><y>${M}</y></x></${record}s>`,
      ]) {
        let error: unknown;
        try {
          parse(text);
        } catch (e) {
          error = e;
        }
        expect(error, text).toBeInstanceOf(FileFormatError);
        expect((error as Error).message).not.toContain(M);
      }
    });

    it('refuses malformed XML, quoting nothing', () => {
      for (const text of [`<root><${record}><${field}>${M}</${record}></root>`, `<root><${record}>${M}`, `<root></wrong>${M}`, `<root><${record}>&${M};</${record}></root>`]) {
        let error: unknown;
        try {
          parse(text);
        } catch (e) {
          error = e;
        }
        expect(error, text).toBeInstanceOf(FileFormatError);
        expect((error as Error).message).not.toContain(M);
      }
    });

    it('refuses an external entity and an entity expansion before any record is read, quoting nothing', () => {
      const xxe = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><root><${record}><${field}>&xxe;</${field}><subject>${M}</subject></${record}></root>`;
      const laughs =
        `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>` +
        `<root><${record}><${field}>&c;</${field}></${record}></root>`;
      for (const text of [xxe, laughs]) {
        let error: unknown;
        try {
          parse(text);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(FileFormatError);
        expect((error as Error).message).not.toMatch(/passwd|aaaa|<!|ENTITY/);
        expect((error as Error).message).not.toContain(M);
      }
    });

    it('reads exactly DESK_MAX_RECORDS records and refuses one more, naming the limit', () => {
      const file = (n: number): string => `<root>${`<${record}><${field}>1</${field}><id>1</id><created_at>2026-12-01T00:00:00Z</created_at><number>N</number></${record}>`.repeat(n)}</root>`;
      expect(parse(file(DESK_MAX_RECORDS))).toHaveLength(DESK_MAX_RECORDS);
      let error: unknown;
      try {
        parse(file(DESK_MAX_RECORDS + 1));
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(FileFormatError);
      expect((error as Error).message).toContain(String(DESK_MAX_RECORDS));
    }, 60_000);
  });

  it('refuses another desk\'s schema', () => {
    expect(() => parseServicenowIncidents(servicenowXml(SERVICENOW_RECORDS), ZENDESK_TICKETS_SCHEMA)).toThrow(FileFormatError);
  });

  it('a record key named __proto__ never reaches a prototype', () => {
    const rows = zd(`<tickets><ticket><__proto__><polluted>yes</polluted></__proto__><status>open</status><subject>${M}</subject><created_at>2026-12-01T00:00:00Z</created_at></ticket></tickets>`);
    expect(rows).toHaveLength(1);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

// ---- Excel -------------------------------------------------------------------------------------------------------

const table = (csv: string): string[][] => readCsv(csv, 1000);
const book = (rows: Cell[][], ...more: Cell[][][]): Uint8Array => makeXlsx([rows, ...more]);
const sheetOf = async (rows: Cell[][]): Promise<string[][]> => readXlsxRows(book(rows), DESK_MAX_RECORDS);

describe('Excel: the same tickets as the CSV give the same rows', () => {
  it.each([
    ['Zendesk', ZENDESK_CSV, zd, ZENDESK_TICKETS_SCHEMA],
    ['Freshdesk', FRESHDESK_CSV, fd, FRESHDESK_TICKETS_SCHEMA],
    ['ServiceNow', SERVICENOW_CSV, sn, SERVICENOW_INCIDENTS_SCHEMA],
  ] as const)('%s: a workbook of the CSV\'s cells', async (_name, csv, parse, schema) => {
    const rows = await sheetOf(table(csv));
    expect(parseDeskTable(rows, schema)).toEqual(parse(csv));
  });

  it('Freshdesk: numbers for ids, real dates for times, and a second sheet that is never read', async () => {
    const wb = book(
      [
        ['Ticket ID', 'Subject', 'Status', 'Priority', 'Source', 'Created time', 'Agent'],
        [201, `${M} refund`, 'Open', 'Urgent', 'Email', new Date('2026-12-15T10:00:00Z'), null],
        [202, `${M} chat`, 'Pending', 'Medium', 'Feedback Widget', new Date('2026-11-01T10:00:00Z'), 'Agent One'],
      ],
      [['Ticket ID', 'Subject'], [999, `${M} other sheet`]],
    );
    const rows = parseDeskTable(await readXlsxRows(wb, DESK_MAX_RECORDS), FRESHDESK_TICKETS_SCHEMA);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r['fd_status'])).toEqual(['pending', 'open']); // oldest created first
    expect(rows.map((r) => r['fd_source'])).toEqual(['feedback_widget', 'email']);
    expect(rows.map((r) => r['fd_has_responder'])).toEqual([1, 0]);
    expect(JSON.stringify(rows)).not.toContain('other sheet');
  });

  it('ServiceNow: the column labels a list shows (Short description, Opened, Assigned to) as well as field names', async () => {
    const labels = await sheetOf([
      ['Number', 'State', 'Priority', 'Short description', 'Opened', 'Assigned to', 'Contact type'],
      ['INC1', 'In Progress', '1 - Critical', `${M} one`, new Date('2026-12-15T10:00:00Z'), 'Agent One', 'Phone'],
      ['INC2', 'On Hold', '3 - Moderate', `${M} two`, new Date('2026-11-01T10:00:00Z'), null, 'Walk-in'],
    ]);
    const names = await sheetOf([
      ['number', 'state', 'priority', 'short_description', 'opened_at', 'assigned_to', 'contact_type'],
      ['INC1', 'In Progress', '1 - Critical', `${M} one`, new Date('2026-12-15T10:00:00Z'), 'Agent One', 'Phone'],
      ['INC2', 'On Hold', '3 - Moderate', `${M} two`, new Date('2026-11-01T10:00:00Z'), null, 'Walk-in'],
    ]);
    const a = parseDeskTable(labels, SERVICENOW_INCIDENTS_SCHEMA);
    expect(a).toEqual(parseDeskTable(names, SERVICENOW_INCIDENTS_SCHEMA));
    expect(a.map((r) => r['sn_state'])).toEqual(['on_hold', 'in_progress']);
    expect(a.map((r) => r['sn_priority'])).toEqual(['moderate', 'critical']);
    expect(a.map((r) => r['sn_has_assignee'])).toEqual([0, 1]);
  });

  it('a row with nothing in it is not a ticket', async () => {
    const rows = await sheetOf([['Ticket ID', 'Status'], [1, 'Open'], [null, null], [2, 'Pending']]);
    expect(parseDeskTable(rows, FRESHDESK_TICKETS_SCHEMA)).toHaveLength(2);
  });
});

describe('Excel: refusals and caps', () => {
  const SCHEMAS: [string, Schema, string[]][] = [
    ['Zendesk', ZENDESK_TICKETS_SCHEMA, ['ID', 'Status']],
    ['Freshdesk', FRESHDESK_TICKETS_SCHEMA, ['Ticket ID', 'Status']],
    ['ServiceNow', SERVICENOW_INCIDENTS_SCHEMA, ['number', 'state']],
  ];
  it.each(SCHEMAS)('%s: a sheet with no column of this desk is refused, quoting nothing', async (_name, schema) => {
    const rows = await sheetOf([['colour', 'shape'], [`${M} red`, `${M} round`]]);
    let error: unknown;
    try {
      parseDeskTable(rows, schema);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FileFormatError);
    expect((error as Error).message).not.toContain(M);
  });

  it.each(SCHEMAS)('%s: a header-only sheet is no rows, and an empty sheet is refused', async (_name, schema, header) => {
    expect(parseDeskTable(await sheetOf([header]), schema)).toEqual([]);
    expect(() => parseDeskTable([], schema)).toThrow(FileFormatError);
  });

  it.each(SCHEMAS)('%s: DESK_MAX_RECORDS rows are read and one more is refused, naming the limit', async (_name, schema, header) => {
    const make = (n: number): string[][] => [header, ...Array.from({ length: n }, (_, i) => [String(i), 'open'])];
    expect(parseDeskTable(make(DESK_MAX_RECORDS), schema)).toHaveLength(DESK_MAX_RECORDS);
    let error: unknown;
    try {
      parseDeskTable(make(DESK_MAX_RECORDS + 1), schema);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FileFormatError);
    expect((error as Error).message).toContain(String(DESK_MAX_RECORDS));
  }, 60_000);

  it('parseDeskTable refuses a schema of no desk, and isDeskSchema tells them apart', () => {
    expect(() => parseDeskTable([['a']], { id: 'har/1', fields: [], dictionaries: {}, source: 'har' } as unknown as Schema)).toThrow();
    expect(isDeskSchema(ZENDESK_TICKETS_SCHEMA) && isDeskSchema(FRESHDESK_TICKETS_SCHEMA) && isDeskSchema(SERVICENOW_INCIDENTS_SCHEMA)).toBe(true);
    expect(isDeskSchema({ id: 'har/1' } as unknown as Schema)).toBe(false);
  });
});
