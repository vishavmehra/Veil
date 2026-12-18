// Shared row validation for the parsers (decision D-30: records are schema-validated at parse time, so the
// evaluator never meets a value outside its field's type). Browser-only code: parsers never run in the backend.
import { lookupField } from '../../core/src/gate/schema';
import type { FieldType, RecordRow, Schema } from '../../core/src/types/labels';

/** The file is not the format the parser reads. The message never quotes file content. */
export class FileFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileFormatError';
  }
}

/**
 * Coerce one value to its field type, or null. Rules are deterministic: an int outside its range, a negative
 * duration, a dictionary value that is not an entry and a non-string opaque value all become null, so free text
 * can never sit in a dictionary field.
 */
export function coerceValue(value: unknown, type: FieldType, schema: Schema): number | string | null {
  switch (type.kind) {
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= type.min && value <= type.max ? value : null;
    case 'ms':
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
    case 'dict': {
      const entries = Object.hasOwn(schema.dictionaries, type.dict) ? schema.dictionaries[type.dict] : undefined;
      return typeof value === 'string' && entries !== undefined && entries.includes(value) ? value : null;
    }
    case 'opaque':
      return typeof value === 'string' ? value : null;
    default: {
      const unreachable: never = type;
      return unreachable;
    }
  }
}

/** Keep only keys the schema knows (exact or wildcard) and coerce each value. Unknown keys are dropped, never kept. */
export function coerceRow(raw: Readonly<Record<string, unknown>>, schema: Schema): RecordRow {
  const row: RecordRow = {};
  for (const [name, value] of Object.entries(raw)) {
    const spec = lookupField(schema, name);
    if (spec !== undefined) row[name] = coerceValue(value, spec.type, schema);
  }
  return row;
}
