// Line-oriented log parser (phase P1). Runs in the browser only; the file never leaves it (invariant I-1).
// DOC-GAP: no document defines the line format. This parser reads
//   <date>[T ]<time>[.mmm][Z|+hh:mm] <LEVEL> <component>[:] <message>
// and skips every line that does not match (continuation lines, stack frames). A timestamp without an offset is read
// as UTC so the result does not depend on the machine's time zone.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { FileFormatError, coerceRow } from './rows';

const LINE =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:[.,](\d{1,3}))?(Z|[+-]\d{2}:?\d{2})?\s+([A-Za-z]+)\s+\[?([\w.-]+)\]?:?\s+(.*)$/;

// The parts of a message that vary from line to line: UUIDs, hex numbers, quoted strings, plain numbers.
const VARIABLE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b0x[0-9a-f]+\b|"[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b/gi;

const LEVEL_ALIASES: Readonly<Record<string, string>> = { warning: 'warn', err: 'error' };
const ARG_SEPARATOR = '\u001f';

interface ParsedLine {
  readonly time: number;
  readonly level: string;
  readonly component: string;
  readonly template: string;
  readonly args: string | undefined;
}

function parseLine(line: string): ParsedLine | undefined {
  const m = LINE.exec(line);
  if (m === null) return undefined;
  const [, date, clock, millis, zone, level, component, message] = m;
  if (date === undefined || clock === undefined || level === undefined || component === undefined || message === undefined) return undefined;
  const offset = zone === undefined ? 'Z' : zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const time = Date.parse(`${date}T${clock}.${(millis ?? '').padEnd(3, '0')}${offset}`);
  if (!Number.isFinite(time)) return undefined;
  const args = message.match(VARIABLE);
  const lower = level.toLowerCase();
  return {
    time,
    level: LEVEL_ALIASES[lower] ?? lower,
    component: component.toLowerCase(),
    template: message.replace(VARIABLE, '{}'),
    args: args === null ? undefined : args.join(ARG_SEPARATOR),
  };
}

/**
 * Parse log text into rows. `start_ms` counts from the earliest line. Level, component and template are dictionary
 * fields, so a value the schema does not list becomes null; the variable parts of the message go into the Sealed
 * `message_args` field. Throws `FileFormatError` only when handed a schema for another source.
 */
export function parseLines(text: string, schema: Schema): RecordRow[] {
  if (schema.source !== 'lines') throw new FileFormatError('Log files need a lines schema');
  const parsed = text.split(/\r?\n/).flatMap((line) => parseLine(line) ?? []);
  const base = parsed.length > 0 ? parsed.reduce((min, p) => Math.min(min, p.time), Number.POSITIVE_INFINITY) : 0;
  return parsed.map((p) =>
    coerceRow(
      {
        start_ms: p.time - base,
        level: p.level,
        component: p.component,
        message_template: p.template,
        message_args: p.args,
      },
      schema,
    ),
  );
}
