// The part of the browser engine that touches the file: read, hash, parse, evaluate. Pure functions over bytes and
// rows. It runs inside `engine.worker.ts` in the browser, and in-process in tests. Rows exist only here: nothing in
// this file sends anything anywhere, and nothing it returns to the main thread holds a record (I-1).
import { DESK_MAX_RECORDS, lookupField } from '@veil/core';
import type { AnswerValue, RecordRow, Schema, TypedProbe } from '@veil/core';
import { evaluate } from '@veil/core/browser';
import { sha256Hex } from '@veil/crypto';
import {
  FileFormatError,
  decodeText,
  isDeskSchema,
  isZip,
  parseConfluencePages,
  parseDeskTable,
  parseFreshdeskTickets,
  parseHar,
  parseJiraIssues,
  parseLines,
  parseServicenowIncidents,
  parseZendeskTickets,
  readXlsxRows,
} from '@veil/parsers';
import { schemaFor } from './schema-for';
import type { LabelOverrides } from './schema-for';

// `schemaFor` and `LabelOverrides` live in ./schema-for (the issue panel's first download reads them without this file's
// evaluator and parsers). They are re-exported here, so no importer of this file changes.
export { schemaFor } from './schema-for';
export type { LabelOverrides } from './schema-for';

/** Counts only. Shown to the data owner on this device; never sent (technical-doc §3.1 keeps rows in the browser). */
export interface FileSummary {
  records: number;
  secretValues: number;
  sealedValues: number;
}

export interface LoadedRows {
  rows: RecordRow[];
  fileHash: string;
  summary: FileSummary;
}

/** How many non-null values sit in Secret and in Sealed fields. Counts only. */
export function summarize(rows: readonly RecordRow[], schema: Schema): FileSummary {
  let secretValues = 0;
  let sealedValues = 0;
  for (const row of rows) {
    for (const [name, value] of Object.entries(row)) {
      if (value === null) continue;
      const label = lookupField(schema, name)?.label;
      if (label === 'secret') secretValues++;
      else if (label === 'sealed') sealedValues++;
    }
  }
  return { records: rows.length, secretValues, sealedValues };
}

/** Read the bytes, hash them, parse them. Throws `FileFormatError` (fixed text) when the file is not the expected format. */
export async function readRows(file: Blob, schema: Schema): Promise<LoadedRows> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fileHash = sha256Hex(bytes);
  const rows = await parseBytes(bytes, schema);
  return { rows, fileHash, summary: summarize(rows, schema) };
}

// A ticket export of a support desk may be an Excel file (a ZIP of XML, so it is read from the bytes, by a reader loaded on
// first use) or text in the encoding the desk chose (ServiceNow's CSV is Windows-1252). Every other schema reads UTF-8, as before.
async function parseBytes(bytes: Uint8Array, schema: Schema): Promise<RecordRow[]> {
  if (!isDeskSchema(schema)) return parseRows(new TextDecoder('utf-8').decode(bytes), schema);
  if (isZip(bytes)) return parseDeskTable(await readXlsxRows(bytes, DESK_MAX_RECORDS), schema);
  return parseRows(decodeText(bytes), schema);
}

// Which reader turns the bytes into rows. The tracker schemas (P2 Agent Gate) read a snapshot of the owner's own Jira or
// Confluence records that this page fetched; they are told apart by schema id because the probe language has only two
// record sources (`requests`, `lines`) and the tracker schemas use `lines`. The support-desk schemas (P2 other support
// desks) read a ticket export the owner dropped, in the format the desk writes (JSON, NDJSON, CSV, XML or an Excel file, which
// `parseBytes` above reads), and also use `lines`.
function parseRows(text: string, schema: Schema): RecordRow[] {
  if (schema.id.startsWith('jira-issues/')) return parseJiraIssues(text, schema);
  if (schema.id.startsWith('confluence-pages/')) return parseConfluencePages(text, schema);
  if (schema.id.startsWith('zendesk-tickets/')) return parseZendeskTickets(text, schema);
  if (schema.id.startsWith('freshdesk-tickets/')) return parseFreshdeskTickets(text, schema);
  if (schema.id.startsWith('servicenow-incidents/')) return parseServicenowIncidents(text, schema);
  return schema.source === 'requests' ? parseHar(text, schema) : parseLines(text, schema);
}

/** Evaluate a typed probe over the rows. The shape check (P-7) runs inside `evaluate`; it throws on a mismatch. */
export function evaluateRows(typed: TypedProbe, rows: readonly RecordRow[], schema: Schema): AnswerValue {
  return evaluate(typed, rows, schema);
}

// ---- The row host: what lives on the far side of the worker boundary ----

export type HostRequest =
  | { kind: 'load'; id: number; file: Blob; schemaId: string; overrides: LabelOverrides }
  | { kind: 'eval'; id: number; typed: TypedProbe; schemaId: string; overrides: LabelOverrides };

/** Responses carry a hash, counts, an answer value or a bare failure. Never a row, never an error message from data. */
export type HostResponse =
  | { kind: 'loaded'; id: number; fileHash: string; summary: FileSummary }
  | { kind: 'load-failed'; id: number; reason: string }
  | { kind: 'value'; id: number; value: AnswerValue }
  | { kind: 'failed'; id: number };

/**
 * Holds the parsed rows in a closure and answers requests. The browser runs it in a Worker; tests run it in-process.
 * A load failure forwards only the parser's own fixed message (it never quotes the file); an evaluation failure
 * forwards nothing, because a message that depended on data would be a channel (D-30, constraints §5).
 */
export function createRowHost(): (request: HostRequest) => Promise<HostResponse> {
  let rows: RecordRow[] = [];
  return async (request) => {
    const schema = schemaFor(request.schemaId, request.overrides);
    if (request.kind === 'load') {
      if (schema === undefined) return { kind: 'load-failed', id: request.id, reason: '' };
      try {
        const loaded = await readRows(request.file, schema);
        rows = loaded.rows;
        return { kind: 'loaded', id: request.id, fileHash: loaded.fileHash, summary: loaded.summary };
      } catch (e) {
        rows = [];
        return { kind: 'load-failed', id: request.id, reason: e instanceof FileFormatError ? e.message : '' };
      }
    }
    try {
      if (schema === undefined) throw new Error('unknown schema');
      return { kind: 'value', id: request.id, value: evaluateRows(request.typed, rows, schema) };
    } catch {
      return { kind: 'failed', id: request.id };
    }
  };
}
