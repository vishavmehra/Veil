// Security review p1 (SSRF): `normalizeDomain` keeps a typed value from steering the domain fetch anywhere but a public web
// site. A WHATWG URL parser (what `fetch` uses) reads a host whose last label is a number as an IPv4 address, and numbers
// come in decimal, octal and `0x` hex. The old check refused only a last label of decimal digits, so `10.0.0.0x1` passed the
// check, was signed into a file name and was fetched as https://10.0.0.1/. Egress is off today; the check must hold anyway.
import { describe, expect, it } from 'vitest';
import { identityFileUrl, normalizeDomain } from '@veil/core';

describe('normalizeDomain: no spelling of an IPv4 address gets through', () => {
  it.each([
    '10.0.0.0x1',
    '127.0.0.0x1',
    '169.254.169.0xfe',
    '1.0x7f',
    '0x7f.0x0.0x0.0x1',
    'a.0x',
    'a.0X7F',
    '192.168.0x101',
  ])('refuses %j', (input) => {
    expect(normalizeDomain(input)).toBeUndefined();
  });

  it('what the URL parser reads as an address is never what normalizeDomain returns', () => {
    for (const input of ['10.0.0.0x1', '127.0.0.0x1', '1.0x7f']) {
      const n = normalizeDomain(input);
      if (n === undefined) continue;
      expect(new URL(identityFileUrl(n)).hostname).toBe(n); // fails when the parser rewrote the host to an address
    }
  });

  it('keeps the ordinary names, including a hex-looking label that is not last', () => {
    expect(normalizeDomain('0x7f.example.com')).toBe('0x7f.example.com');
    expect(normalizeDomain('a.0xz')).toBe('a.0xz'); // not a hex number, so a name
    expect(normalizeDomain('acme-supply.com')).toBe('acme-supply.com');
  });
});
