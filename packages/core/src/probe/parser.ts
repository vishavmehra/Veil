// Recursive-descent parser for the probe grammar in technical-doc §5.1 (with D-37). Protected logic P-1:
// no construct adds iteration, binding or string output. Anything outside the grammar is refused.
import { MAX_BUCKETS, MAX_GROUPS, MAX_IN_LIST, MAX_PREDICATE_DEPTH, MAX_WITHIN_MS } from '../config';
import { ProbeError } from '../errors';
import type { Agg, Ast, CmpOp, FieldRef, Group, Literal, Operand, Output, Picked, Pred, Source } from './ast';
import { lex, type Keyword, type Punct, type Token } from './lexer';

interface Cursor {
  toks: Token[];
  i: number;
}

const CMP_OPS: readonly string[] = ['==', '!=', '<', '<=', '>', '>='] satisfies CmpOp[];
const FIELD_FORMS = ['header', 'query', 'has_header'] as const;

/** Parses probe text into a syntax tree. Throws `ProbeError` with a `RefusalRule`. */
export function parseProbe(text: string): Ast {
  const c: Cursor = { toks: lex(text), i: 0 };
  expectKw(c, 'from');
  const source = parseSource(c);
  const where = acceptKw(c, 'where') ? parsePred(c, 1) : undefined;
  const group = acceptKw(c, 'group') ? parseGroup(c) : undefined;
  if (peek(c).kind === 'eof') throw noShape('the probe has no return clause');
  expectKw(c, 'return');
  const output = parseOutput(c);
  if (peek(c).kind !== 'eof') throw unexpected(peek(c), 'the end of the probe');
  return { source, ...(where ? { where } : {}), ...(group ? { group } : {}), output };
}

// ---- cursor helpers ------------------------------------------------------------------------------------

const peek = (c: Cursor): Token => c.toks[c.i] ?? { kind: 'eof', pos: -1 };

function next(c: Cursor): Token {
  const t = peek(c);
  if (t.kind !== 'eof') c.i++;
  return t;
}

const isKw = (t: Token, kw: Keyword) => t.kind === 'kw' && t.value === kw;
const isPunct = (t: Token, p: Punct) => t.kind === 'punct' && t.value === p;

function acceptKw(c: Cursor, kw: Keyword): boolean {
  if (!isKw(peek(c), kw)) return false;
  c.i++;
  return true;
}

function acceptPunct(c: Cursor, p: Punct): boolean {
  if (!isPunct(peek(c), p)) return false;
  c.i++;
  return true;
}

function expectKw(c: Cursor, kw: Keyword): void {
  if (!acceptKw(c, kw)) throw unexpected(peek(c), `"${kw}"`);
}

function expectPunct(c: Cursor, p: Punct): void {
  if (!acceptPunct(c, p)) throw unexpected(peek(c), `"${p}"`);
}

function expectInt(c: Cursor): number {
  const t = next(c);
  if (t.kind !== 'int') throw unexpected(t, 'an integer');
  return t.value;
}

function expectIdent(c: Cursor): string {
  const t = next(c);
  if (t.kind !== 'ident') throw unexpected(t, 'a name');
  return t.value;
}

function unexpected(t: Token, wanted: string): ProbeError {
  const got = t.kind === 'eof' ? 'the end of the probe' : `${JSON.stringify(String(t.value))} at ${t.pos}`;
  return new ProbeError('parse-error', `expected ${wanted}, found ${got}`);
}

const noShape = (why: string) =>
  new ProbeError('no-output-shape', `${why}; return needs "as bool", "in buckets [...]" or "as dict(...)"`);

// ---- clauses -------------------------------------------------------------------------------------------

function parseSource(c: Cursor): Source {
  if (acceptKw(c, 'requests')) return 'requests';
  if (acceptKw(c, 'lines')) return 'lines';
  throw unexpected(peek(c), '"requests" or "lines"');
}

function parseGroup(c: Cursor): Group {
  expectKw(c, 'by');
  const by = parseField(c);
  expectKw(c, 'in');
  const values = parseLiteralList(c);
  if (values.length > MAX_GROUPS - 1) {
    throw new ProbeError(
      'too-many-outputs',
      `group by lists ${values.length} values; at most ${MAX_GROUPS - 1}`,
    );
  }
  return { by, values };
}

function parseLiteralList(c: Cursor): Literal[] {
  expectPunct(c, '[');
  const values = [parseLiteral(c)];
  while (acceptPunct(c, ',')) values.push(parseLiteral(c));
  expectPunct(c, ']');
  return values;
}

function parseLiteral(c: Cursor): Literal {
  const t = next(c);
  if (t.kind === 'int') return { kind: 'int', value: t.value };
  if (t.kind === 'str') return { kind: 'str', value: t.value };
  throw unexpected(t, 'a number or a string');
}

/** field := IDENT ("." IDENT)* | header("x") | query("x") | has_header("x"). Names resolve per D-37. */
function parseField(c: Cursor): FieldRef {
  const head = expectIdent(c);
  const form = FIELD_FORMS.find((f) => f === head);
  if (form && acceptPunct(c, '(')) {
    const t = next(c);
    if (t.kind !== 'str') throw unexpected(t, 'a quoted name');
    expectPunct(c, ')');
    return { kind: 'field', form, schemaName: `${form}.${t.value.toLowerCase()}` };
  }
  const parts = [head];
  while (acceptPunct(c, '.')) parts.push(expectIdent(c));
  return { kind: 'field', form: 'path', schemaName: parts.join('.') };
}

// ---- predicates ----------------------------------------------------------------------------------------

// ponytail: depth counts syntactic nesting (parentheses, "not", after/before), not tree depth; it also
// bounds recursion so deep input fails closed instead of exhausting the stack.
function nest(depth: number): number {
  if (depth > MAX_PREDICATE_DEPTH) {
    throw new ProbeError('parse-error', `conditions are nested deeper than ${MAX_PREDICATE_DEPTH} levels`);
  }
  return depth;
}

function parsePred(c: Cursor, depth: number): Pred {
  const parts = [parseAnd(c, nest(depth))];
  while (acceptKw(c, 'or')) parts.push(parseAnd(c, depth));
  return parts.length === 1 ? parts[0]! : { kind: 'or', parts };
}

function parseAnd(c: Cursor, depth: number): Pred {
  const parts = [parseNot(c, depth)];
  while (acceptKw(c, 'and')) parts.push(parseNot(c, depth));
  return parts.length === 1 ? parts[0]! : { kind: 'and', parts };
}

function parseNot(c: Cursor, depth: number): Pred {
  if (acceptKw(c, 'not')) return { kind: 'not', inner: parseNot(c, nest(depth + 1)) };
  return parseAtom(c, depth);
}

function parseAtom(c: Cursor, depth: number): Pred {
  if (acceptPunct(c, '(')) {
    const p = parsePred(c, depth + 1);
    expectPunct(c, ')');
    return p;
  }
  const t = peek(c);
  if (isKw(t, 'after') || isKw(t, 'before')) return parseWindow(c, depth);
  const left = parseOperand(c);
  if (acceptKw(c, 'in')) {
    const values = parseLiteralList(c);
    if (values.length > MAX_IN_LIST)
      throw new ProbeError('parse-error', `an in-list holds at most ${MAX_IN_LIST} values`);
    return { kind: 'in', operand: left, values };
  }
  const op = next(c);
  if (op.kind !== 'punct' || !CMP_OPS.includes(op.value)) throw unexpected(op, 'a comparison or "in"');
  return { kind: 'cmp', op: op.value as CmpOp, left, right: parseOperand(c) };
}

function parseWindow(c: Cursor, depth: number): Pred {
  const dir = isKw(next(c), 'after') ? 'after' : 'before';
  expectPunct(c, '(');
  const inner = parsePred(c, depth + 1);
  expectPunct(c, ',');
  expectKw(c, 'within');
  const withinMs = expectInt(c);
  expectKw(c, 'ms');
  expectPunct(c, ')');
  if (withinMs > MAX_WITHIN_MS) throw new ProbeError('parse-error', `within is at most ${MAX_WITHIN_MS} ms`);
  return { kind: 'window', dir, inner, withinMs };
}

function parseOperand(c: Cursor): Operand {
  const t = peek(c);
  if (t.kind === 'int' || t.kind === 'str') return parseLiteral(c);
  if (t.kind === 'ident') return parseField(c);
  throw unexpected(t, 'a field or a literal');
}

// ---- output --------------------------------------------------------------------------------------------

function parseOutput(c: Cursor): Output {
  const t = peek(c);
  if (isKw(t, 'same')) return parseSame(c);
  if (isKw(t, 'first') || isKw(t, 'last')) {
    const picked = parsePicked(c);
    if (!acceptKw(c, 'as') || !acceptKw(c, 'dict'))
      throw noShape('a picked field must be returned "as dict(...)"');
    expectPunct(c, '(');
    const dict = expectIdent(c);
    expectPunct(c, ')');
    return { kind: 'pick-dict', picked, dict };
  }
  const agg = parseAgg(c);
  if (acceptKw(c, 'in')) {
    if (!acceptKw(c, 'buckets')) throw noShape('"in" must be followed by "buckets"');
    return { kind: 'agg-buckets', agg, edges: parseEdges(c) };
  }
  if (acceptKw(c, 'as') && acceptKw(c, 'bool')) return { kind: 'agg-bool', agg };
  throw noShape('the aggregate has no shape');
}

function parseSame(c: Cursor): Output {
  expectKw(c, 'same');
  expectPunct(c, '(');
  const a = parsePicked(c);
  expectPunct(c, ',');
  const b = parsePicked(c);
  expectPunct(c, ')');
  if (!acceptKw(c, 'as') || !acceptKw(c, 'bool')) throw noShape('same(...) must be returned "as bool"');
  return { kind: 'same', a, b };
}

function parsePicked(c: Cursor): Picked {
  const t = next(c);
  if (!isKw(t, 'first') && !isKw(t, 'last')) throw noShape('expected first or last before a picked field');
  const pick = isKw(t, 'first') ? 'first' : 'last';
  expectPunct(c, '.');
  return { pick, field: parseField(c) };
}

function parseAgg(c: Cursor): Agg {
  const t = next(c);
  if (t.kind !== 'kw') throw noShape('return must start with an aggregate, same(...) or first/last');
  switch (t.value) {
    case 'count':
    case 'exists':
      expectPunct(c, '(');
      expectPunct(c, ')');
      return { kind: t.value };
    case 'min':
    case 'max':
    case 'p50':
    case 'p95': {
      expectPunct(c, '(');
      const field = parseField(c);
      expectPunct(c, ')');
      return { kind: 'stat', fn: t.value, field };
    }
    default:
      throw noShape('return must start with an aggregate, same(...) or first/last');
  }
}

/** Bucket edges: 1..MAX_BUCKETS strictly increasing non-negative integers, else `type-error` (D-37 5). */
function parseEdges(c: Cursor): number[] {
  expectPunct(c, '[');
  const edges = [expectInt(c)];
  while (acceptPunct(c, ',')) edges.push(expectInt(c));
  expectPunct(c, ']');
  if (edges.length > MAX_BUCKETS) throw new ProbeError('type-error', `at most ${MAX_BUCKETS} bucket edges`);
  if (edges.some((e, k) => k > 0 && e <= edges[k - 1]!)) {
    throw new ProbeError('type-error', 'bucket edges must be strictly increasing');
  }
  return edges;
}
