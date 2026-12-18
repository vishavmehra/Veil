// `decodeText`: the bytes of a support-desk export as text. ServiceNow's CSV is Windows-1252 by default, so these tests use
// real 0x80 to 0x9F bytes (the range where Windows-1252 and Latin-1 differ) and not text round-tripped through UTF-8.
import { describe, expect, it } from 'vitest';
import { decodeText } from '../../packages/parsers/src';

const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

// Every byte from 0x80 to 0x9F that Windows-1252 defines, and the character it is.
const C1: [number, string][] = [
  [0x80, '\u20AC'], [0x82, '\u201A'], [0x83, '\u0192'], [0x84, '\u201E'], [0x85, '\u2026'], [0x86, '\u2020'], [0x87, '\u2021'],
  [0x88, '\u02C6'], [0x89, '\u2030'], [0x8a, '\u0160'], [0x8b, '\u2039'], [0x8c, '\u0152'], [0x8e, '\u017D'], [0x91, '\u2018'],
  [0x92, '\u2019'], [0x93, '\u201C'], [0x94, '\u201D'], [0x95, '\u2022'], [0x96, '\u2013'], [0x97, '\u2014'], [0x98, '\u02DC'],
  [0x99, '\u2122'], [0x9a, '\u0161'], [0x9b, '\u203A'], [0x9c, '\u0153'], [0x9e, '\u017E'], [0x9f, '\u0178'],
];

describe('decodeText', () => {
  it.each(C1)('reads the lone byte 0x%s of a Windows-1252 file as its character', (byte, char) => {
    expect(decodeText(bytes(...ascii('a,'), byte, ...ascii(',z')))).toBe(`a,${char},z`);
  });

  it('reads a whole Windows-1252 line, accents and curly quotes together', () => {
    // "Zo\u00EB\u2019s \u201Cprinter\u201D \u2013 caf\u00E9 \u20AC5" in Windows-1252
    const line = bytes(...ascii('Zo'), 0xeb, 0x92, ...ascii('s '), 0x93, ...ascii('printer'), 0x94, 0x20, 0x96, ...ascii(' caf'), 0xe9, 0x20, 0x80, 0x35);
    expect(decodeText(line)).toBe('Zo\u00EB\u2019s \u201Cprinter\u201D \u2013 caf\u00E9 \u20AC5');
  });

  it('reads valid UTF-8 as UTF-8, with or without a byte order mark', () => {
    const utf8 = new TextEncoder().encode('Zo\u00EB \u2019 \u20AC \u{1F600}');
    expect(decodeText(utf8)).toBe('Zo\u00EB \u2019 \u20AC \u{1F600}');
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]))).toBe('Zo\u00EB \u2019 \u20AC \u{1F600}');
  });

  it('reads plain ASCII the same under every reading', () => {
    expect(decodeText(bytes(...ascii('number,state\r\nINC1,2\r\n')))).toBe('number,state\r\nINC1,2\r\n');
  });

  it('believes a UTF-16 byte order mark (Excel "Unicode text")', () => {
    const le = [0xff, 0xfe, ...[...'a\tb\u20AC'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])];
    const be = [0xfe, 0xff, ...[...'a\tb\u20AC'].flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 0xff])];
    expect(decodeText(bytes(...le))).toBe('a\tb\u20AC');
    expect(decodeText(bytes(...be))).toBe('a\tb\u20AC');
  });

  it('believes an XML declaration that names an encoding, even when the bytes are also valid UTF-8', () => {
    // 0xC3 0xA9 is "\u00E9" in UTF-8 and two characters in Windows-1252: the declaration decides.
    const head = ascii('<?xml version="1.0" encoding="windows-1252"?><r>');
    expect(decodeText(bytes(...head, 0xc3, 0xa9))).toBe('<?xml version="1.0" encoding="windows-1252"?><r>\u00C3\u00A9');
    const iso = ascii("<?xml version='1.0' encoding='ISO-8859-1'?><r>");
    expect(decodeText(bytes(...iso, 0xe9))).toBe("<?xml version='1.0' encoding='ISO-8859-1'?><r>\u00E9");
  });

  it('reads a declared UTF-8 file as UTF-8, and falls back to Windows-1252 when it is not valid UTF-8 after all', () => {
    const head = ascii('<?xml version="1.0" encoding="UTF-8"?><r>');
    expect(decodeText(bytes(...head, 0xc3, 0xa9))).toBe('<?xml version="1.0" encoding="UTF-8"?><r>\u00E9');
    expect(decodeText(bytes(...head, 0xe9))).toBe('<?xml version="1.0" encoding="UTF-8"?><r>\u00E9');
  });

  it('ignores an encoding name this runtime does not know', () => {
    const head = ascii('<?xml version="1.0" encoding="no-such-encoding"?><r>');
    expect(decodeText(bytes(...head, 0x41))).toBe('<?xml version="1.0" encoding="no-such-encoding"?><r>A');
  });

  it('reads an empty file as empty text', () => {
    expect(decodeText(new Uint8Array(0))).toBe('');
  });
});
