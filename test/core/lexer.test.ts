import { describe, expect, it } from 'vitest';
import { MAX_PROBE_CHARS } from '../../packages/core/src/config';
import { ProbeError } from '../../packages/core/src/errors';
import { lex } from '../../packages/core/src/probe/lexer';

const kinds = (text: string) => lex(text).map((t) => t.kind);
const values = (text: string) => lex(text).map((t) => ('value' in t ? t.value : '<eof>'));

function rejects(text: string, rule = 'parse-error') {
  try {
    lex(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ProbeError);
    expect((e as ProbeError).rule).toBe(rule);
    return;
  }
  throw new Error(`lexer accepted ${JSON.stringify(text)}`);
}

describe('lexer', () => {
  it('splits keywords, identifiers, integers, strings and punctuation', () => {
    expect(values('from requests where a.b_1 == "x" return count()')).toEqual([
      'from',
      'requests',
      'where',
      'a',
      '.',
      'b_1',
      '==',
      'x',
      'return',
      'count',
      '(',
      ')',
      '<eof>',
    ]);
    expect(kinds('from x 12 "s" [ ] ,')).toEqual([
      'kw',
      'ident',
      'int',
      'str',
      'punct',
      'punct',
      'punct',
      'eof',
    ]);
  });

  it('reads all six comparison operators', () => {
    expect(values('== != < <= > >=').slice(0, 6)).toEqual(['==', '!=', '<', '<=', '>', '>=']);
    expect(values('a<=1').slice(0, 3)).toEqual(['a', '<=', 1]);
  });

  it('accepts 2000ms and 2000 ms alike', () => {
    expect(values('2000ms')).toEqual([2000, 'ms', '<eof>']);
    expect(values('2000 ms')).toEqual([2000, 'ms', '<eof>']);
  });

  it('skips spaces, tabs, newlines and # comments', () => {
    expect(values('from\t# a comment == "\n requests\r\n')).toEqual(['from', 'requests', '<eof>']);
  });

  it('keywords are case-sensitive: FROM is an identifier', () => {
    expect(kinds('FROM')[0]).toBe('ident');
    expect(kinds('p95 p96')).toEqual(['kw', 'ident', 'eof']);
  });

  it('handles the two string escapes and nothing else', () => {
    expect(values('"a\\"b\\\\c"')[0]).toBe('a"b\\c');
    rejects('"a\\nb"');
    rejects('"unterminated');
    rejects('"ends in escape\\');
  });

  it('caps strings at 256 characters', () => {
    expect(values(`"${'x'.repeat(256)}"`)[0]).toHaveLength(256);
    rejects(`"${'x'.repeat(257)}"`);
  });

  it('caps the probe at MAX_PROBE_CHARS', () => {
    expect(kinds(' '.repeat(MAX_PROBE_CHARS))).toEqual(['eof']);
    rejects(' '.repeat(MAX_PROBE_CHARS + 1));
  });

  it('rejects characters outside the grammar', () => {
    for (const bad of [';', '=', '!', '-1', "'x'", '{', '}', '$', '@', '*', '+', String.fromCharCode(0xa0), 'x\u0000'])
      rejects(bad);
  });

  it('rejects integers beyond the safe range', () => {
    expect(values('9007199254740991')[0]).toBe(Number.MAX_SAFE_INTEGER);
    rejects('9007199254740992');
  });

  it('records the position of each token', () => {
    expect(lex('from  x').map((t) => t.pos)).toEqual([0, 6, 7]);
  });
});
