// The CSV reader the support-desk parsers use: quotes, line breaks inside quotes, separators, and what it refuses.
import { describe, expect, it } from 'vitest';
import { readCsv } from '../../packages/parsers/src/csv';
import { FileFormatError } from '../../packages/parsers/src/rows';

const MAX = 1_000;

describe('readCsv', () => {
  it('reads rows and cells, with LF, CRLF or CR line ends and no final line end', () => {
    const want = [['a', 'b'], ['1', '2'], ['3', '4']];
    expect(readCsv('a,b\n1,2\n3,4\n', MAX)).toEqual(want);
    expect(readCsv('a,b\r\n1,2\r\n3,4\r\n', MAX)).toEqual(want);
    expect(readCsv('a,b\r1,2\r3,4', MAX)).toEqual(want);
  });

  it('reads a quoted cell with a separator, a doubled quote and a line break in it', () => {
    expect(readCsv('a,b\n"x, y","say ""hi""\nthere"\n', MAX)).toEqual([['a', 'b'], ['x, y', 'say "hi"\nthere']]);
  });

  it('keeps empty cells, including a last one after a trailing separator, and skips empty lines', () => {
    expect(readCsv('a,b,c\n1,,3\n\n,,\n4,5,', MAX)).toEqual([['a', 'b', 'c'], ['1', '', '3'], ['', '', ''], ['4', '5', '']]);
  });

  it('uses the separator the header line uses most: semicolon or tab', () => {
    expect(readCsv('a;b\n1;2', MAX)).toEqual([['a', 'b'], ['1', '2']]);
    expect(readCsv('a\tb\n1\t2', MAX)).toEqual([['a', 'b'], ['1', '2']]);
    expect(readCsv('"a;b",c\n1,2', MAX)).toEqual([['a;b', 'c'], ['1', '2']]); // a separator inside quotes does not count
  });

  it('keeps stray text after a closing quote instead of failing', () => {
    expect(readCsv('a\n"x"y\n', MAX)).toEqual([['a'], ['xy']]);
  });

  it('refuses a quote that is never closed, with a fixed message that does not quote the file', () => {
    let error: unknown;
    try {
      readCsv('a,b\n1,"SYNTHETIC-PRIVATE never closed', MAX);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FileFormatError);
    expect((error as Error).message).not.toContain('SYNTHETIC-PRIVATE');
  });

  it('allows exactly maxRows data rows after the header and refuses one more', () => {
    const rows = (n: number): string => ['h', ...Array.from({ length: n }, (_, i) => String(i))].join('\n');
    expect(readCsv(rows(3), 3)).toHaveLength(4);
    expect(() => readCsv(rows(4), 3)).toThrow(FileFormatError);
  });

  it('reads an empty text as no rows', () => {
    expect(readCsv('', MAX)).toEqual([]);
  });
});
