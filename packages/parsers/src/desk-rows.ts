// What the support-desk parsers (Zendesk, Freshdesk, ServiceNow) share: reading an export file in whichever format the
// desk produced it (one JSON document, one JSON object per line, CSV or XML as text; a table of cells, which is what an
// Excel sheet gives) into plain records, and the small conversions
// from a record's values to schema values. Browser-only code: the export never leaves the owner's browser (I-1). Every
// value goes through `coerceRow`, so a column the schema does not list is dropped and free text can never sit in a
// dictionary field (D-30). Errors are fixed texts; none quotes the file.
import { DESK_MAX_RECORDS } from '../../core/src/config';
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { readCsv, tooMany } from './csv';
import { FileFormatError } from './rows';
import { ageBucket, byAge, entryOf, isObject, parseTime, textOf } from './tracker-rows';
import { readXml } from './xml';
import type { XmlElement } from './xml';

export type Raw = Readonly<Record<string, unknown>>;

/** Joins the items of a list (tags) into one value. A unit separator cannot be typed into a ticket field. */
export const SEP = '\u001f';

export interface DeskSpec {
  /** Shown in error messages: "Zendesk". */
  readonly name: string;
  /** The schema id up to the version: `zendesk-tickets/`. */
  readonly schemaPrefix: string;
  /** Keys under which a JSON document holds its list of records (`tickets`). A document with none of them is one record. */
  readonly listKeys: readonly string[];
  /** Key that wraps each record (Zendesk writes `{"ticket":{...}}` per line). */
  readonly unwrapKey?: string;
  /** CSV header (lower-case) -> record key. Absent: the lower-cased header is the key (ServiceNow's headers are field names). */
  readonly csvColumns?: Readonly<Record<string, string>>;
  /** With no `csvColumns`: header labels (lower-case) an Excel or CSV export may use instead of field names -> record key. */
  readonly labelColumns?: Readonly<Record<string, string>>;
  /**
   * XML element (name lower-cased, `-` as `_`) -> the record key JSON uses, with the numeric codes an XML export writes where
   * JSON writes a name. Applied only when the record has no element of the JSON name. Other elements are read under their own names.
   */
  readonly xmlFields?: Readonly<Record<string, { readonly key: string; readonly codes?: Readonly<Record<string, string>> }>>;
  /** Record keys of which at least one must exist, or the file is not this desk's export. */
  readonly markers: readonly string[];
  readonly createdKey: string;
  readonly updatedKey: string;
  readonly rowOf: (schema: Schema, record: Raw, now: number) => RecordRow;
}

const notExport = (name: string): FileFormatError => new FileFormatError(`This is not a ${name} export.`);

// ---- values -------------------------------------------------------------------------------------------------------

const own = (table: Readonly<Record<string, string>>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** A non-empty text or whole number, or the `value` (else `display_value`) of a `{ value, display_value }` reference. */
export function scalar(v: unknown): string | undefined {
  if (typeof v === 'string') return v === '' ? undefined : v;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : undefined;
  return isObject(v) ? (scalar(v['value']) ?? scalar(v['display_value'])) : undefined;
}

/** 1 when the record has a value for `key`, 0 when it has the key without one, undefined when it has no such key. */
export const present = (record: Raw, key: string): number | undefined =>
  Object.hasOwn(record, key) ? (scalar(record[key]) === undefined ? 0 : 1) : undefined;

/** A list of tags as one value; a text (a CSV cell) as it is. */
export function tagsOf(v: unknown): string | undefined {
  const items = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];
  return Array.isArray(v) ? (items.length === 0 ? undefined : items.join(SEP)) : scalar(v);
}

/** Lower case, every run of other characters one underscore: "Feedback Widget" -> `feedback_widget`. */
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function candidates(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (typeof v === 'number') return [String(v)];
  return isObject(v) ? [v['value'], v['display_value']].flatMap((c) => (typeof c === 'string' || typeof c === 'number' ? [String(c)] : [])) : [];
}

/**
 * The dictionary entry for a choice value, or `other`. A value is read as the vendor wrote it (a name, `Feedback Widget`),
 * as its numeric code (`7`, looked up in `codes`), or as a code followed by a name (`1 - Critical`). A reference object
 * is read by its `value`, then its `display_value`. Nothing here keeps the original text.
 */
export function choice(dictionary: readonly string[] | undefined, codes: Readonly<Record<string, string>>, v: unknown): string {
  for (const c of candidates(v)) {
    const n = norm(c);
    const lead = /^(\d+)(?:_|$)/.exec(n)?.[1];
    const hit = own(codes, n) ?? (lead === undefined ? undefined : own(codes, lead)) ?? n.replace(/^\d+_/, '');
    const entry = entryOf(dictionary, hit);
    if (entry !== 'other') return entry;
  }
  return 'other';
}

/** `YYYY-MM-DD[T ]HH:MM[:SS[.fff]][Z|+hh:mm]` or a bare date, as ISO with a zone; no zone means UTC, so no machine time zone matters. A date in another format is not read. */
export function isoOf(v: unknown): string | undefined {
  const text = scalar(v);
  if (text === undefined) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text.trim());
  return m === null ? undefined : `${m[1] ?? ''}T${m[2] ?? '00:00'}${m[3] ?? ':00'}${m[4] ?? 'Z'}`;
}

/** Custom fields as `<family>.<name>` entries: a name the probe language can write, a value that is not empty. */
export function customFields(family: string, pairs: Iterable<readonly [unknown, unknown]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of pairs) {
    const name = typeof key === 'string' || typeof key === 'number' ? String(key).toLowerCase() : '';
    const text = textOf(value);
    if (/^[a-z_][a-z0-9_]*$/.test(name) && text !== undefined && text !== '') out[`${family}.${name}`] = text;
  }
  return out;
}

// ---- reading a file -----------------------------------------------------------------------------------------------

function ndjson(text: string, name: string): unknown[] {
  const out: unknown[] = [];
  let i = 0;
  while (i < text.length) {
    const end = text.indexOf('\n', i);
    const line = text.slice(i, end === -1 ? text.length : end).trim();
    i = end === -1 ? text.length : end + 1;
    if (line === '') continue;
    if (out.length >= DESK_MAX_RECORDS) throw tooMany(DESK_MAX_RECORDS);
    try {
      out.push(JSON.parse(line));
    } catch {
      throw notExport(name);
    }
  }
  return out;
}

function jsonRecords(text: string, spec: DeskSpec): Raw[] {
  let items: unknown[];
  try {
    const doc: unknown = JSON.parse(text);
    const listKey = isObject(doc) ? spec.listKeys.find((k) => Array.isArray(doc[k])) : undefined;
    const list = Array.isArray(doc) ? doc : isObject(doc) && listKey !== undefined ? doc[listKey] : [doc];
    items = Array.isArray(list) ? list : [];
  } catch {
    items = ndjson(text, spec.name); // not one document: one JSON object per line, which is how Zendesk writes its export
  }
  if (items.length > DESK_MAX_RECORDS) throw tooMany(DESK_MAX_RECORDS);
  const wrap = spec.unwrapKey;
  const records = items.flatMap((x) => {
    const inner = wrap !== undefined && isObject(x) ? x[wrap] : undefined;
    const record = isObject(inner) ? inner : x;
    return isObject(record) ? [record] : [];
  });
  // A list that holds nothing but numbers or text, or objects with none of this desk's keys, is not this desk's export.
  if ((items.length > 0 && records.length === 0) || (records.length > 0 && !records.some((r) => spec.markers.some((m) => Object.hasOwn(r, m))))) {
    throw notExport(spec.name);
  }
  return records;
}

/** Records from a table of cells, header row first: a CSV file, or the first sheet of an Excel file. */
function tableRecords(table: readonly (readonly string[])[], spec: DeskSpec): Raw[] {
  const [header, ...all] = table;
  const body = all.filter((cells) => cells.some((c) => c !== '')); // a line with nothing in it is not a ticket
  if (body.length > DESK_MAX_RECORDS) throw tooMany(DESK_MAX_RECORDS);
  const keys = (header ?? []).map((h) => {
    const name = h.trim().toLowerCase().replace(/\s+/g, ' ');
    return spec.csvColumns === undefined ? (own(spec.labelColumns ?? {}, name) ?? name) : own(spec.csvColumns, name);
  });
  if (!keys.some((k) => k !== undefined && spec.markers.includes(k))) throw notExport(spec.name);
  return body.map((cells) => {
    const record: Record<string, unknown> = {};
    keys.forEach((key, i) => {
      if (key !== undefined && !Object.hasOwn(record, key)) record[key] = cells[i] ?? null;
    });
    return record; // an empty cell is a value that is not there: `present` reads '' as 0
  });
}

// ---- XML ----------------------------------------------------------------------------------------------------------

const xmlKey = (name: string): string => name.slice(name.lastIndexOf(':') + 1).toLowerCase().replace(/[-.]/g, '_');

function xmlValue(el: XmlElement): unknown {
  if (el.attrs['nil'] === 'true') return null;
  if (el.children.length === 0) {
    const text = el.text.trim();
    const shown = el.attrs['display_value']; // ServiceNow writes a reference's label next to its sys_id
    return shown === undefined ? text : { value: text, display_value: shown };
  }
  const list = el.attrs['type'] === 'array' || (el.children.length > 1 && new Set(el.children.map((c) => c.name)).size === 1);
  return list ? el.children.map(xmlValue) : xmlRecord(el);
}

/** An element's children as a record: a repeated name becomes a list; an element that holds elements becomes a record. */
function xmlRecord(el: XmlElement): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const child of el.children) {
    const key = xmlKey(child.name);
    if (key === '__proto__') continue; // an own property of this record, never its prototype
    const value = xmlValue(child);
    const earlier = out[key];
    out[key] = Object.hasOwn(out, key) ? [...(Array.isArray(earlier) ? earlier : [earlier]), value] : value;
  }
  return out;
}

/**
 * Records from XML text: each element directly under the root that holds elements is one record (Zendesk's `<tickets><ticket>`,
 * ServiceNow's `<unload><incident>`); a root that holds only leaves is itself one record. `readXml` refuses what is unsafe.
 */
function xmlRecords(text: string, spec: DeskSpec): Raw[] {
  const records: Record<string, unknown>[] = [];
  const leaves: XmlElement[] = [];
  readXml(text, (child) => {
    if (child.children.length === 0) {
      leaves.push(child);
      return;
    }
    if (records.length >= DESK_MAX_RECORDS) throw tooMany(DESK_MAX_RECORDS);
    records.push(xmlRecord(child));
  });
  const found = records.length > 0 ? records : leaves.length > 0 ? [xmlRecord({ name: '', attrs: {}, children: leaves, text: '' })] : [];
  for (const r of found) {
    for (const [from, { key, codes }] of Object.entries(spec.xmlFields ?? {})) {
      if (!Object.hasOwn(r, from) || Object.hasOwn(r, key)) continue;
      const code = scalar(r[from]);
      r[key] = code !== undefined && codes !== undefined ? (own(codes, code) ?? code) : r[from];
    }
  }
  if (found.length > 0 && !found.some((r) => spec.markers.some((m) => Object.hasOwn(r, m)))) throw notExport(spec.name);
  return found;
}

/** Which of the four formats the text is: JSON starts with `{` or `[`, XML with `<`, anything else is read as CSV. */
function recordsOf(text: string, spec: DeskSpec): Raw[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const first = body.trimStart().charAt(0);
  if (first === '') throw notExport(spec.name);
  if (first === '<') return xmlRecords(body, spec);
  return first === '{' || first === '[' ? jsonRecords(body, spec) : tableRecords(readCsv(body, DESK_MAX_RECORDS), spec);
}

function build(records: readonly Raw[], schema: Schema, spec: DeskSpec): RecordRow[] {
  let now = Number.NEGATIVE_INFINITY; // no spread: files can be large
  for (const r of records) {
    for (const key of [spec.createdKey, spec.updatedKey]) {
      const t = parseTime(isoOf(r[key]));
      if (Number.isFinite(t) && t > now) now = t;
    }
  }
  return byAge(
    records.map((r) => ({ row: spec.rowOf(schema, r, now), created: parseTime(isoOf(r[spec.createdKey])), id: Number(r['id']) })),
  ).map((x) => x.row);
}

const checked = (schema: Schema, spec: DeskSpec): void => {
  if (!schema.id.startsWith(spec.schemaPrefix)) throw new FileFormatError(`${spec.name} exports need a ${spec.schemaPrefix}1 schema`);
};

/**
 * Parse a ticket export into rows, oldest created first (a record with no readable date last), so the order never
 * depends on how the desk ordered its file. Ages are measured from the newest date in the file, so the result needs no
 * clock. Values that do not fit the schema become null; columns the schema does not know are dropped. Throws
 * `FileFormatError` (a fixed message, never the data) when the text is not this desk's export, has more than
 * `DESK_MAX_RECORDS` records, or is handed another desk's schema.
 */
export function parseDesk(text: string, schema: Schema, spec: DeskSpec): RecordRow[] {
  checked(schema, spec);
  return build(recordsOf(text, spec), schema, spec);
}

/** The same for a table of cells (the first sheet of an Excel export, header row first) instead of text. */
export function parseDeskTable(table: readonly (readonly string[])[], schema: Schema, spec: DeskSpec): RecordRow[] {
  checked(schema, spec);
  return build(tableRecords(table, spec), schema, spec);
}

/** The Public age bucket of a record's date, as of `now`. */
export const ageOf = (now: number, v: unknown): string => ageBucket(now, isoOf(v));
