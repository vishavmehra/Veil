// The support-desk parsers as one family, for the code that reads a file's bytes (the engine kernel): which schemas are desk
// schemas, and the entry for an Excel sheet, which arrives as a table of cells and not as text. Browser-only, like every parser.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { type DeskSpec, parseDeskTable as parseTable } from './desk-rows';
import { FRESHDESK } from './freshdesk';
import { SERVICENOW } from './servicenow';
import { ZENDESK } from './zendesk';

const DESKS: readonly DeskSpec[] = [ZENDESK, FRESHDESK, SERVICENOW];

/** True for the schemas of a support-desk export (`zendesk-tickets/1`, `freshdesk-tickets/1`, `servicenow-incidents/1`). */
export const isDeskSchema = (schema: Schema): boolean => DESKS.some((d) => schema.id.startsWith(d.schemaPrefix));

/** Rows from a table of cells (header row first), read as the desk the schema names. A schema of no desk is refused. */
export function parseDeskTable(table: readonly (readonly string[])[], schema: Schema): RecordRow[] {
  const spec = DESKS.find((d) => schema.id.startsWith(d.schemaPrefix));
  if (spec === undefined) throw new Error('parsers: not a support-desk schema');
  return parseTable(table, schema, spec);
}
