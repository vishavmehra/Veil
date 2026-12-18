// Excel exports (.xlsx) of the support desks, read as rows of text like a CSV file. Browser-only code, like every parser: the
// file never leaves the owner's browser (I-1). The reading is done by the `read-excel-file` package, in its single-thread
// build (the other builds start Web Workers of their own, and this already runs in one). It is loaded on first use, so a
// page that never opens an Excel file never downloads it; in the engine worker the bundler places it in the worker's own
// script, which is outside every first-paint budget. Only the first sheet is read. Errors are fixed texts: none quotes the file.
import { FileFormatError } from './rows';
import { tooMany } from './csv';

/** An .xlsx file is a ZIP archive: it starts with the local file header signature `PK\x03\x04`. */
export const isZip = (b: Uint8Array): boolean => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** A cell as the text a CSV file would hold: a date as an ISO time (UTC), a number or flag as written, an empty cell as ''. */
function cellText(v: unknown): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return typeof v === 'boolean' ? String(v) : '';
}

/**
 * The first sheet of an .xlsx file, header row included, every cell as text. A file with more than `maxRows` rows after the
 * header is refused, not cut. Anything the reader cannot open (not a spreadsheet, a damaged archive) is the one fixed message.
 */
export async function readXlsxRows(bytes: Uint8Array, maxRows: number): Promise<string[][]> {
  let sheet: readonly (readonly unknown[])[];
  try {
    const { readSheet } = await import('read-excel-file/universal-single-thread');
    sheet = await readSheet(bytes);
  } catch {
    throw new FileFormatError('This is not an Excel (.xlsx) file, or it could not be read.');
  }
  if (sheet.length > maxRows + 1) throw tooMany(maxRows); // the header is row 0
  return sheet.map((row) => row.map(cellText));
}
