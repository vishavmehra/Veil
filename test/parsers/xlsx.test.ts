// The Excel reader (packages/parsers/src/xlsx.ts) over small synthetic workbooks written by `makeXlsx`: the first sheet as
// rows of text, dates as ISO times, a file that is not a workbook, and the record cap. No refusal quotes the file.
import { describe, expect, it } from 'vitest';
import { DESK_MAX_RECORDS } from '../../packages/core/src/config';
import { FileFormatError, isZip, readXlsxRows } from '../../packages/parsers/src';
import { makeXlsx, zip } from './xlsx-fixture';

const MARK = 'SYNTHETIC-PRIVATE';

async function refusal(bytes: Uint8Array, max = 10): Promise<string> {
  try {
    await readXlsxRows(bytes, max);
  } catch (e) {
    expect(e).toBeInstanceOf(FileFormatError);
    return (e as Error).message;
  }
  throw new Error('expected a refusal');
}

describe('readXlsxRows', () => {
  it('reads the first sheet as rows of text: strings, numbers, flags, dates in UTC, and empty cells', async () => {
    const book = makeXlsx([
      [
        ['id', 'name', 'when', 'flag', 'ratio'],
        [101, `${MARK} caf\u00E9 & <b>`, new Date('2026-12-01T10:30:00Z'), true, 1.5],
        [102, null, new Date('2026-12-02T00:00:00Z'), false, null],
      ],
    ]);
    expect(await readXlsxRows(book, 10)).toEqual([
      ['id', 'name', 'when', 'flag', 'ratio'],
      ['101', `${MARK} caf\u00E9 & <b>`, '2026-12-01T10:30:00.000Z', 'true', '1.5'],
      ['102', '', '2026-12-02T00:00:00.000Z', 'false', ''],
    ]);
  });

  it('reads a workbook whose parts are deflated, as Excel writes them', async () => {
    const cells = [['id', 'name'], [1, `${MARK} caf\u00E9 <b>`], [2, 'x'.repeat(5000)]];
    const rows = await readXlsxRows(makeXlsx([cells], true), 10);
    expect(rows).toEqual(await readXlsxRows(makeXlsx([cells]), 10));
    expect(rows[2]?.[1]).toHaveLength(5000);
    expect(makeXlsx([cells], true).length).toBeLessThan(makeXlsx([cells]).length);
  });

  it('reads only the first sheet', async () => {
    const book = makeXlsx([[['first'], ['one']], [['second'], [`${MARK} two`]]]);
    const rows = await readXlsxRows(book, 10);
    expect(rows).toEqual([['first'], ['one']]);
    expect(JSON.stringify(rows)).not.toContain(MARK);
  });

  it('is a ZIP archive: isZip tells one from text', () => {
    expect(isZip(makeXlsx([[['a']]]))).toBe(true);
    expect(isZip(new TextEncoder().encode('id,status\n1,open'))).toBe(false);
    expect(isZip(new Uint8Array([0x50, 0x4b, 0x03]))).toBe(false);
  });

  it('reads exactly the cap of rows after the header and refuses one more, naming the limit and nothing else', async () => {
    const rows = (n: number): (string | number)[][] => [['id', 'status'], ...Array.from({ length: n }, (_, i) => [i, 'open'])];
    expect(await readXlsxRows(makeXlsx([rows(3)]), 3)).toHaveLength(4);
    const message = await refusal(makeXlsx([[['id', 'status'], [1, `${MARK} a`], [2, 'b'], [3, 'c'], [4, 'd']]]), 3);
    expect(message).toContain('3');
    expect(message).not.toContain(MARK);
  });

  it('reads a workbook of DESK_MAX_RECORDS rows and refuses one more', async () => {
    const rows = (n: number): (string | number)[][] => [['id', 'status'], ...Array.from({ length: n }, (_, i) => [i, 'open'])];
    expect(await readXlsxRows(makeXlsx([rows(DESK_MAX_RECORDS)]), DESK_MAX_RECORDS)).toHaveLength(DESK_MAX_RECORDS + 1);
    expect(await refusal(makeXlsx([rows(DESK_MAX_RECORDS + 1)]), DESK_MAX_RECORDS)).toContain(String(DESK_MAX_RECORDS));
  }, 60_000);

  it.each([
    ['text', new TextEncoder().encode(`${MARK},a,b\n1,2,3`)],
    ['an empty file', new Uint8Array(0)],
    ['a ZIP header and nothing else', Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4])],
    ['a ZIP archive that is not a workbook', zip({ 'readme.txt': MARK, 'data/x.xml': `<a>${MARK}</a>` })],
    ['a damaged workbook', makeXlsx([[['id'], [MARK]]]).slice(0, 120)],
  ])('refuses %s with one fixed message', async (_name, bytes) => {
    const message = await refusal(bytes);
    expect(message).not.toContain(MARK);
    expect(message).toBe(await refusal(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 9])));
  });
});
