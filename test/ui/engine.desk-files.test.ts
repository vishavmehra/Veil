// P2-3 desk-exports through the browser engine's file reader (engine.kernel.ts): an Excel workbook, an XML export, and a
// ServiceNow CSV in Windows-1252 are read from their bytes in this page; a file that is not what its schema names, an
// attack in XML and an over-cap workbook are each refused with a fixed message that quotes nothing (I-1).
import { describe, expect, it } from 'vitest';
import { DESK_MAX_RECORDS, SCHEMAS } from '@veil/core';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost, readRows } from '../../static/shared/engine.kernel';
import { readCsv } from '../../packages/parsers/src/csv';
import { SECRET_MARK, SERVICENOW_CSV, SERVICENOW_RECORDS, ZENDESK_CSV, FRESHDESK_CSV, ZENDESK_NDJSON } from '../parsers/desk-samples';
import { type Cell, makeXlsx } from '../parsers/xlsx-fixture';

const M = SECRET_MARK;
const schema = (id: string) => {
  const s = SCHEMAS[id];
  if (s === undefined) throw new Error(`no schema ${id}`);
  return s;
};
const blob = (bytes: Uint8Array | string): Blob => new Blob([bytes as BlobPart]);
const SN = 'servicenow-incidents/1';
const ZD = 'zendesk-tickets/1';
const FD = 'freshdesk-tickets/1';

async function refusal(file: Blob, schemaId: string): Promise<string> {
  const engine = createEngine({ invoke: () => Promise.resolve({ ok: true } as never), evaluator: evaluatorFromTransport(createRowHost()), autoTick: false, now: () => 0, wait: () => Promise.resolve() });
  const failure = await engine.loadFile(Object.assign(file, { name: 'export' }), schemaId, {}).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(Error);
  const reason = (failure as { reason?: string }).reason ?? '';
  expect(reason).not.toBe('');
  expect(reason).not.toContain(M);
  expect((failure as Error).message).not.toContain(M);
  return reason;
}

describe('Excel through the file reader', () => {
  it.each([
    ['Zendesk', ZD, ZENDESK_CSV],
    ['Freshdesk', FD, FRESHDESK_CSV],
    ['ServiceNow', SN, SERVICENOW_CSV],
  ])('%s: a workbook reads to the rows its CSV reads to, with counts only in the summary', async (_n, id, csv) => {
    const book = makeXlsx([readCsv(csv, 1000)]);
    const fromBook = await readRows(blob(book), schema(id));
    const fromCsv = await readRows(blob(csv), schema(id));
    expect(fromBook.rows).toEqual(fromCsv.rows);
    expect(fromBook.summary).toEqual(fromCsv.summary);
    expect(fromBook.summary.records).toBeGreaterThan(0);
    expect(fromBook.fileHash).not.toBe(fromCsv.fileHash); // the hash is of the bytes the owner holds
    expect(JSON.stringify(fromBook.summary)).not.toContain(M);
  });

  it('refuses a workbook handed to a schema that reads no workbook (a HAR file schema), with the parser\'s fixed message', async () => {
    await refusal(blob(makeXlsx([[['Ticket ID', 'Status'], [1, 'Open']]])), 'har/1'); // read as text, as before: not a HAR file
  });

  it('refuses a workbook that is not this desk\'s export, a ZIP that is not a workbook, and a damaged workbook', async () => {
    const book = makeXlsx([[['colour', 'shape'], [`${M} red`, `${M} round`]]]);
    const a = await refusal(blob(book), ZD);
    expect(a).toMatch(/Zendesk/);
    const b = await refusal(blob(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode(M)])), SN);
    expect(b).toMatch(/Excel/);
    const c = await refusal(blob(book.slice(0, 150)), FD);
    expect(c).toMatch(/Excel/);
  });

  it('refuses a workbook of more than DESK_MAX_RECORDS rows, naming the limit', async () => {
    const rows: Cell[][] = [['ID', 'Status'], ...Array.from({ length: DESK_MAX_RECORDS + 1 }, (_, i) => [i, 'Open'])];
    expect(await refusal(blob(makeXlsx([rows])), ZD)).toContain(String(DESK_MAX_RECORDS));
  }, 60_000);

  it('answers a Public probe the same on two workbooks that differ only in Secret and Sealed values', async () => {
    const make = (tag: string): Uint8Array =>
      makeXlsx([
        [
          ['number', 'state', 'priority', 'short_description', 'caller_id', 'assigned_to', 'opened_at'],
          ['INC1', 'In Progress', '1 - Critical', `${tag} one`, `${tag} Pat`, '', new Date('2026-12-15T10:00:00Z')],
          ['INC2', 'On Hold', '3 - Moderate', `${tag} two`, `${tag} Sam`, `${tag} Agent`, new Date('2026-12-01T10:00:00Z')],
          ['INC3', 'In Progress', '2 - High', `${tag} three`, `${tag} Kim`, '', new Date('2026-12-16T10:00:00Z')],
        ],
      ]);
    const sch = schema(SN);
    const ask = (rows: Awaited<ReturnType<typeof readRows>>['rows'], text: string) =>
      evaluate(typeProbe({ id: 'p', text, schemaId: SN, sender: 's', sig: '' }, parseProbe(text), sch), rows, sch);
    const a = await readRows(blob(make('ALPHA')), sch);
    const b = await readRows(blob(make('OMEGA-OMEGA')), sch);
    const probes = [
      'from lines where sn_state == "in_progress" return count() in buckets [0, 1, 2, 3]',
      'from lines where sn_has_assignee == 0 return count() in buckets [0, 1, 2, 3]',
      'from lines where sn_priority == "critical" return exists() as bool',
    ];
    for (const text of probes) expect(ask(a.rows, text)).toEqual(ask(b.rows, text));
    expect(a.fileHash).not.toBe(b.fileHash);
  });
});

describe('XML through the file reader', () => {
  const zendesk = `<?xml version="1.0" encoding="UTF-8"?><tickets type="array"><ticket><status-id>1</status-id><priority-id>4</priority-id><created-at>2026-12-16T10:00:00Z</created-at><updated-at>2026-12-16T10:00:00Z</updated-at><requester-id>9001</requester-id><assignee-id nil="true"/><subject>${M} one</subject></ticket></tickets>`;

  it('reads a Zendesk XML export, and the summary holds counts only', async () => {
    const loaded = await readRows(blob(zendesk), schema(ZD));
    expect(loaded.rows).toHaveLength(1);
    expect(loaded.rows[0]).toMatchObject({ zd_status: 'open', zd_priority: 'urgent', zd_has_assignee: 0 });
    expect(JSON.stringify(loaded.summary)).not.toContain(M);
  });

  it('refuses an external entity and an expansion attack with the parser\'s fixed message, quoting nothing', async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE t [<!ENTITY x SYSTEM "file:///etc/passwd">]><tickets><ticket><status>open</status><subject>&x;${M}</subject></ticket></tickets>`;
    const bomb = `<?xml version="1.0"?><!DOCTYPE t [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><tickets><ticket><status>&b;</status></ticket></tickets>`;
    for (const text of [xxe, bomb]) {
      const reason = await refusal(blob(text), ZD);
      expect(reason).toMatch(/XML/);
      expect(reason).not.toMatch(/passwd|aaaa|ENTITY/);
    }
  });

  it('reads an XML export whose declaration says Windows-1252, from the bytes', async () => {
    const head = new TextEncoder().encode(`<?xml version="1.0" encoding="windows-1252"?><tickets><ticket><status>open</status><created_at>2026-12-16T10:00:00Z</created_at><requester_id>1</requester_id><subject>caf`);
    const tail = new TextEncoder().encode('</subject></ticket></tickets>');
    const bytes = Uint8Array.from([...head, 0xe9, 0x92, ...tail]); // e-acute and a right single quote, as Windows-1252 writes them
    const loaded = await readRows(blob(bytes), schema(ZD));
    expect(loaded.rows[0]?.['zd_subject']).toBe('caf\u00E9\u2019');
  });
});

describe('Windows-1252 CSV through the file reader', () => {
  // The characters in the 0x80 to 0x9F range, written as the bytes Windows-1252 uses (they are invalid UTF-8 on their own).
  const header = 'number,state,opened_at,short_description,caller_id\r\n';
  const row = (text: number[]): number[] => [
    ...new TextEncoder().encode('INC0000001,2,2026-12-15 10:00:00,'),
    ...text,
    ...new TextEncoder().encode(',Pat\r\n'),
  ];
  const file = (text: number[]): Uint8Array => Uint8Array.from([...new TextEncoder().encode(header), ...row(text)]);

  it('decodes the bytes 0x80 to 0x9F as Windows-1252 and not as Latin-1 or as replacement characters', async () => {
    // 0x80 euro, 0x85 ellipsis, 0x91 and 0x92 single quotes, 0x93 and 0x94 double quotes, 0x96 en dash, 0x99 trade mark
    const loaded = await readRows(blob(file([0x80, 0x85, 0x91, 0x92, 0x93, 0x94, 0x96, 0x99, 0xe9])), schema(SN));
    expect(loaded.rows).toHaveLength(1);
    expect(loaded.rows[0]?.['sn_short_description']).toBe('\u20AC\u2026\u2018\u2019\u201C\u201D\u2013\u2122\u00E9');
    expect(loaded.rows[0]?.['sn_short_description']).not.toContain('\uFFFD');
  });

  it('reads the same file in UTF-8 as before, with or without a byte order mark', async () => {
    const utf8 = new TextEncoder().encode(header + 'INC0000001,2,2026-12-15 10:00:00,caf\u00E9 \u20AC,Pat\r\n');
    const plain = await readRows(blob(utf8), schema(SN));
    const bom = await readRows(blob(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8])), schema(SN));
    expect(plain.rows[0]?.['sn_short_description']).toBe('caf\u00E9 \u20AC');
    expect(bom.rows).toEqual(plain.rows);
  });

  it('the schemas that are not a desk\'s keep reading UTF-8 only: a Windows-1252 byte is not decoded as one', async () => {
    const line = [...new TextEncoder().encode('2026-12-01T10:00:00.000Z INFO auth: it'), 0x92, ...new TextEncoder().encode('s done 42')];
    const loaded = await readRows(blob(Uint8Array.from(line)), schema('lines/1'));
    expect(loaded.rows).toHaveLength(1);
    expect(JSON.stringify(loaded.rows)).not.toContain('\u2019'); // no right single quote: the byte stayed a replacement character
  });

  it('keeps JSON and NDJSON exports working through the byte path', async () => {
    const loaded = await readRows(blob(ZENDESK_NDJSON), schema(ZD));
    expect(loaded.rows.length).toBe(6);
    const sn = await readRows(blob(JSON.stringify({ result: SERVICENOW_RECORDS })), schema(SN));
    expect(sn.rows.length).toBe(SERVICENOW_RECORDS.length);
  });
});
