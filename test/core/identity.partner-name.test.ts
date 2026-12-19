// The display name an administrator gives a paired site (owner approval 2026-12-19 14:00 IST, D-243). It is a label on this
// site only, never an identity (I-7), so the rules are about what can be shown safely: plain printable text, short.
import { describe, expect, it } from 'vitest';
import { PARTNER_NAME_MAX_CHARS, cleanPartnerName } from '@veil/core';

describe('cleanPartnerName', () => {
  it('keeps a plain name as it is', () => {
    expect(cleanPartnerName('Northwind')).toEqual({ ok: true, name: 'Northwind' });
    expect(cleanPartnerName("Harbor Bank & Trust, N.A. (EU) O'Neil_2")).toEqual({
      ok: true,
      name: "Harbor Bank & Trust, N.A. (EU) O'Neil_2",
    });
  });

  it('trims the ends and folds runs of spaces into one', () => {
    expect(cleanPartnerName('  Northwind   Traders \n')).toEqual({ ok: true, name: 'Northwind Traders' });
  });

  it('an empty or blank name is allowed and means "no name"', () => {
    expect(cleanPartnerName('')).toEqual({ ok: true, name: '' });
    expect(cleanPartnerName('  \t ')).toEqual({ ok: true, name: '' });
  });

  it('accepts letters, marks and numbers of any script, and symbols', () => {
    for (const name of ['Müller GmbH', '東京 製作所', 'Åkerlund', 'شركة الشمال', 'Café ☕', 'देवनागरी', 'Plant 7']) {
      expect(cleanPartnerName(name)).toEqual({ ok: true, name });
    }
  });

  it(`refuses a name over ${PARTNER_NAME_MAX_CHARS} characters, counting characters and not UTF-16 units`, () => {
    expect(cleanPartnerName('a'.repeat(PARTNER_NAME_MAX_CHARS))).toEqual({ ok: true, name: 'a'.repeat(PARTNER_NAME_MAX_CHARS) });
    expect(cleanPartnerName('a'.repeat(PARTNER_NAME_MAX_CHARS + 1))).toEqual({ ok: false, reason: 'too-long' });
    const wide = '😀'.repeat(PARTNER_NAME_MAX_CHARS); // two UTF-16 units each, one character each
    expect(cleanPartnerName(wide)).toEqual({ ok: true, name: wide });
    expect(cleanPartnerName(wide + '😀')).toEqual({ ok: false, reason: 'too-long' });
  });

  it('is measured after trimming, so padding never makes a name too long', () => {
    expect(cleanPartnerName(`  ${'a'.repeat(PARTNER_NAME_MAX_CHARS)}  `).ok).toBe(true);
  });

  it.each([
    ['a tab inside', 'North\twind'],
    ['a line break inside', 'North\nwind'],
    ['a NUL', 'North\u0000wind'],
    ['an escape', '\u001bNorthwind'],
    ['a DEL', 'North\u007fwind'],
    ['a right-to-left override', 'Northwind\u202Egnp.exe'],
    ['a zero-width space', 'North\u200Bwind'],
    ['a zero-width joiner on its own', 'North\u200Dwind'],
    ['a byte-order mark', '\uFEFFNorth\uFEFFwind'],
    ['a non-breaking space', 'North\u00A0wind'],
    ['an ideographic space', 'North\u3000wind'],
    ['a line separator', 'North\u2028wind'],
    ['a private-use character', 'North\uE000wind'],
    ['an unassigned code point', 'North\u{10FFFF}wind'],
    ['a lone surrogate', 'North\uD800wind'],
  ])('refuses %s', (_why, raw) => {
    expect(cleanPartnerName(raw)).toEqual({ ok: false, reason: 'bad-characters' });
  });

  it('reports bad characters before length, so the message names the real problem', () => {
    expect(cleanPartnerName('\u0007'.repeat(PARTNER_NAME_MAX_CHARS + 5))).toEqual({ ok: false, reason: 'bad-characters' });
  });
});
