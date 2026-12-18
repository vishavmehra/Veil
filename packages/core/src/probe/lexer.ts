// Tokens for the probe language. Lexical rules: probe-language.md §8.1. Part of protected logic P-1.
import { MAX_PROBE_CHARS } from '../config';
import { ProbeError } from '../errors';

// CONFIG-GAP: probe-language.md §8.1 caps string literals at 256 characters; config.ts has no constant.
const MAX_STRING_CHARS = 256;

export const KEYWORDS = [
  'from',
  'where',
  'group',
  'by',
  'return',
  'in',
  'buckets',
  'as',
  'bool',
  'dict',
  'and',
  'or',
  'not',
  'after',
  'before',
  'within',
  'ms',
  'first',
  'last',
  'same',
  'count',
  'exists',
  'min',
  'max',
  'p50',
  'p95',
  'requests',
  'lines',
] as const;

export type Keyword = (typeof KEYWORDS)[number];

const PUNCTS = ['==', '!=', '<=', '>=', '<', '>', '(', ')', '[', ']', ',', '.'] as const;

export type Punct = (typeof PUNCTS)[number];

export type Token =
  | { kind: 'kw'; value: Keyword; pos: number }
  | { kind: 'ident'; value: string; pos: number }
  | { kind: 'int'; value: number; pos: number }
  | { kind: 'str'; value: string; pos: number }
  | { kind: 'punct'; value: Punct; pos: number }
  | { kind: 'eof'; pos: number };

const isKeyword = (s: string): s is Keyword => (KEYWORDS as readonly string[]).includes(s);
const isDigit = (c: string) => c >= '0' && c <= '9';
const isIdentStart = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdentPart = (c: string) => isIdentStart(c) || isDigit(c);

/** Splits probe text into tokens, ending with one `eof` token. Throws `ProbeError('parse-error')`. */
export function lex(text: string): Token[] {
  if (text.length > MAX_PROBE_CHARS) {
    throw new ProbeError('parse-error', `the probe is longer than ${MAX_PROBE_CHARS} characters`);
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
    } else if (c === '#') {
      while (i < text.length && text.charAt(i) !== '\n') i++;
    } else if (isDigit(c)) {
      const end = scan(text, i, isDigit);
      const value = Number(text.slice(i, end));
      if (!Number.isSafeInteger(value)) throw new ProbeError('parse-error', `integer at ${i} is too large`);
      tokens.push({ kind: 'int', value, pos: i });
      i = end;
    } else if (isIdentStart(c)) {
      const end = scan(text, i, isIdentPart);
      const word = text.slice(i, end);
      tokens.push(
        isKeyword(word) ? { kind: 'kw', value: word, pos: i } : { kind: 'ident', value: word, pos: i },
      );
      i = end;
    } else if (c === '"') {
      const [value, end] = lexString(text, i);
      tokens.push({ kind: 'str', value, pos: i });
      i = end;
    } else {
      const p = PUNCTS.find((s) => text.startsWith(s, i));
      if (!p) throw new ProbeError('parse-error', `unexpected character ${JSON.stringify(c)} at ${i}`);
      tokens.push({ kind: 'punct', value: p, pos: i });
      i += p.length;
    }
  }
  tokens.push({ kind: 'eof', pos: i });
  return tokens;
}

function scan(text: string, from: number, ok: (c: string) => boolean): number {
  let j = from;
  while (j < text.length && ok(text.charAt(j))) j++;
  return j;
}

/** Reads a double-quoted string at `start`. Only `\"` and `\\` escapes exist. Returns [value, index after]. */
function lexString(text: string, start: number): [string, number] {
  let value = '';
  let j = start + 1;
  while (j < text.length) {
    const c = text.charAt(j);
    if (c === '"') {
      if (value.length > MAX_STRING_CHARS) {
        throw new ProbeError(
          'parse-error',
          `string at ${start} is longer than ${MAX_STRING_CHARS} characters`,
        );
      }
      return [value, j + 1];
    }
    if (c === '\\') {
      const next = text.charAt(j + 1);
      if (next !== '"' && next !== '\\') throw new ProbeError('parse-error', `bad escape in string at ${j}`);
      value += next;
      j += 2;
    } else {
      value += c;
      j++;
    }
  }
  throw new ProbeError('parse-error', `string at ${start} is not closed`);
}
