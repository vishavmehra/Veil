// A small CSV reader for support-desk exports (RFC 4180: double-quoted cells, "" for a quote, line breaks inside quotes).
// No dependency, and no regular expression over the file: the reader walks it once. Browser-only code, like every parser.
// It reads comma, semicolon or tab separated text; the separator is the one most used in the header line.
import { FileFormatError } from './rows';

const SEPARATORS = [',', ';', '\t'] as const;

/** The same fixed text for every cause of "too much": an error here never quotes the file. */
export const tooMany = (max: number): FileFormatError =>
  new FileFormatError(`This export has more than ${max} records. Export a shorter period.`);

/** The separator that occurs most, outside quotes, on the first line. Ties and an empty line give a comma. */
function sniff(text: string): string {
  const counts = new Map<string, number>();
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  return SEPARATORS.reduce((best, s) => ((counts.get(s) ?? 0) > (counts.get(best) ?? 0) ? s : best), ',');
}

/**
 * Parse CSV text into rows of cells, header row included. An empty line is skipped. More than `maxRows` rows after the
 * header throws; so does a quote that is never closed (the file is not CSV, or was cut short).
 */
export function readCsv(text: string, maxRows: number): string[][] {
  const sep = sniff(text);
  const rows: string[][] = [];
  const n = text.length;
  let row: string[] = [];
  let i = 0;
  const endRow = (): void => {
    if (row.length > 1 || (row[0] ?? '') !== '') {
      if (rows.length > maxRows) throw tooMany(maxRows); // the header is row 0
      rows.push(row);
    }
    row = [];
  };
  while (i < n) {
    let cell = '';
    if (text.charAt(i) === '"') {
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q === -1) throw new FileFormatError('This is not a CSV file: a quoted value is never closed.');
        cell += text.slice(i, q);
        if (text.charAt(q + 1) === '"') {
          cell += '"';
          i = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
    }
    let j = i;
    while (j < n && text.charAt(j) !== sep && text.charAt(j) !== '\n' && text.charAt(j) !== '\r') j++;
    cell += text.slice(i, j); // the whole cell when unquoted; stray text after a closing quote is kept, not an error
    i = j;
    row.push(cell);
    const ch = text.charAt(i);
    if (ch === sep) {
      i++;
      if (i >= n) row.push('');
    } else {
      if (ch === '\r' && text.charAt(i + 1) === '\n') i++;
      i++;
      endRow();
    }
  }
  endRow();
  return rows;
}
