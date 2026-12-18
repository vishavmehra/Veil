// P-1 (constraints §3, technical-doc §5.1, testing.md §3.1): the probe language is closed. It has no construct beyond
// the grammar of §5.1: no iteration, no binding, no string construction, no new operator. A new construct is a new way for
// information to leave, so adding one must be a deliberate change that fails this test first.
//
// How the guarantee is checked:
//   1. A reference recogniser, written here straight from the EBNF of §5.1, decides what the grammar derives. Whatever
//      the parser accepts, the reference must accept too ("every accepted string derives from the grammar"). The parser
//      may refuse more than the grammar (it also enforces limits); it may never accept more.
//   2. Strings derived from the grammar are accepted (the parser is not stricter than the documented language).
//   3. Valid probes are damaged with tokens from a larger vocabulary (for, let, =, +, concat, map, $, `, ; ...), and the
//      foreign constructs of a real language are inserted at every position of several probes.
//   4. The lexer's reserved words are exactly the grammar's terminals, and the syntax tree has exactly the node kinds
//      of the grammar, checked by the compiler and by an exhaustive visitor.
import * as fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { ProbeError } from '../../packages/core/src/errors';
import { KEYWORDS } from '../../packages/core/src/probe/lexer';
import { parseProbe } from '../../packages/core/src/probe/parser';
import type { Agg, Ast, CmpOp, FieldRef, Group, Literal, Operand, Output, Pick, Picked, Pred, Source, Stat } from '../../packages/core/src/probe/ast';
import type { AnswerValue } from '../../packages/core/src/types/answer';
import type { OutputShape } from '../../packages/core/src/types/probe';

// ---- 1. the reference recogniser: technical-doc §5.1, token by token -------------------------------------

/** Words that are terminals of §5.1. `header`, `query` and `has_header` are written as terminals there but are IDENT-shaped. */
const TERMINAL_WORDS = [
  'from', 'requests', 'lines', 'where', 'or', 'and', 'not', 'after', 'before', 'within', 'ms', 'group', 'by', 'in',
  'return', 'buckets', 'as', 'bool', 'dict', 'same', 'first', 'last', 'count', 'exists', 'min', 'max', 'p50', 'p95',
];
const RESERVED = new Set(TERMINAL_WORDS);
const CMP = ['==', '!=', '<', '<=', '>', '>='];
const isInt = (t: string | undefined): boolean => t !== undefined && /^\d+$/.test(t);
const isStr = (t: string | undefined): boolean => t !== undefined && t.length >= 2 && t.startsWith('"') && t.endsWith('"');
const isIdent = (t: string | undefined): boolean => t !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(t) && !RESERVED.has(t);

const FAIL = Symbol('not derived by the grammar');

/** True when the token list is a `probe` of §5.1. Limits that are not grammar (list lengths, bucket order) are not checked. */
function derives(tokens: readonly string[]): boolean {
  let i = 0;
  const fail = (): never => {
    throw FAIL;
  };
  const next = (): string | undefined => tokens[i++];
  const eat = (t: string): boolean => (tokens[i] === t ? (i++, true) : false);
  const need = (t: string): void => {
    if (!eat(t)) fail();
  };
  const int = (): void => {
    if (!isInt(next())) fail();
  };
  const str = (): void => {
    if (!isStr(next())) fail();
  };
  const ident = (): void => {
    if (!isIdent(next())) fail();
  };
  const literal = (): void => {
    if (isInt(tokens[i]) || isStr(tokens[i])) i++;
    else fail();
  };
  const literalList = (): void => {
    need('[');
    literal();
    while (eat(',')) literal();
    need(']');
  };
  const field = (): void => {
    const t = tokens[i];
    if ((t === 'header' || t === 'query' || t === 'has_header') && tokens[i + 1] === '(') {
      i += 2;
      str();
      need(')');
      return;
    }
    ident();
    while (eat('.')) ident();
  };
  const operand = (): void => {
    if (isInt(tokens[i]) || isStr(tokens[i])) literal();
    else field();
  };
  const atom = (): void => {
    if (eat('(')) {
      orPred();
      need(')');
    } else if (tokens[i] === 'after' || tokens[i] === 'before') {
      i++;
      need('(');
      orPred();
      need(',');
      need('within');
      int();
      need('ms');
      need(')');
    } else {
      operand();
      if (eat('in')) literalList();
      else {
        const op = next();
        if (op === undefined || !CMP.includes(op)) fail();
        operand();
      }
    }
  };
  const notPred = (): void => {
    if (eat('not')) notPred();
    else atom();
  };
  const andPred = (): void => {
    notPred();
    while (eat('and')) notPred();
  };
  const orPred = (): void => {
    andPred();
    while (eat('or')) andPred();
  };
  const pick = (): void => {
    const t = next();
    if (t !== 'first' && t !== 'last') fail();
    need('.');
    field();
  };
  const agg = (): void => {
    const t = next();
    if (t === 'count' || t === 'exists') {
      need('(');
      need(')');
    } else if (t === 'min' || t === 'max' || t === 'p50' || t === 'p95') {
      need('(');
      field();
      need(')');
    } else fail();
  };
  const output = (): void => {
    if (eat('same')) {
      need('(');
      pick();
      need(',');
      pick();
      need(')');
      need('as');
      need('bool');
    } else if (tokens[i] === 'first' || tokens[i] === 'last') {
      pick();
      need('as');
      need('dict');
      need('(');
      ident();
      need(')');
    } else {
      agg();
      if (eat('in')) {
        need('buckets');
        need('[');
        int();
        while (eat(',')) int();
        need(']');
      } else {
        need('as');
        need('bool');
      }
    }
  };
  try {
    need('from');
    if (!eat('requests') && !eat('lines')) fail();
    if (eat('where')) orPred();
    if (eat('group')) {
      need('by');
      field();
      need('in');
      literalList();
    }
    need('return');
    output();
    return i === tokens.length;
  } catch (e) {
    if (e === FAIL) return false;
    throw e;
  }
}

/** Runs the real parser: `true` if it accepts, `false` if it refuses with a ProbeError. Anything else is a bug. */
function parses(tokens: readonly string[]): boolean {
  try {
    parseProbe(tokens.join(' '));
    return true;
  } catch (e) {
    expect(e, tokens.join(' ')).toBeInstanceOf(ProbeError);
    return false;
  }
}

// ---- tokens --------------------------------------------------------------------------------------------

const quote = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Splits probe text into the tokens used here. Foreign characters are not matched, so write those by hand. */
const tokensOf = (text: string): string[] =>
  text.match(/"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_]*|\d+|==|!=|<=|>=|[<>()[\],.]/g) ?? [];

/** Symbols that no construct of the grammar uses. A probe containing one outside a string must be refused. */
const FOREIGN_SYMBOLS = ['=', '+', '-', '*', '/', '%', '$', '`', ';', '{', '}', "'", '&&', '||', '!', '?', ':', '=>', '@', '~', '^', '|', '&'];
/** Words of other languages. They are legal field names, so they only matter in the positions of a construct. */
const FOREIGN_WORDS = ['for', 'let', 'concat', 'map', 'select', 'substr', 'regex', 'field', 'contains', 'like', 'if', 'else', 'while', 'fn', 'var', 'string', 'join', 'reduce'];

const VOCABULARY = [
  ...TERMINAL_WORDS,
  ...CMP,
  ...['(', ')', '[', ']', ',', '.', 'header', 'query', 'has_header', 'a', 'status', 'kind', 'x_1'],
  ...['0', '1', '7', '2000', '60000', '"x"', '"a b"', '""'],
  ...FOREIGN_SYMBOLS,
  ...FOREIGN_WORDS,
];

// ---- 2. strings the grammar derives --------------------------------------------------------------------

const cat = (...parts: string[][]): string[] => parts.flat();
// Names that are legal IDENTs even though other languages reserve them: the language must not.
const identT = fc.constantFrom('a', 'status', 'kind', 'x_1', 'Mixed', 'let', 'for', 'map', 'concat', 'select');
const intT = fc.constantFrom('0', '1', '5', '200', '2000');
const strT = fc.string({ maxLength: 6 }).map(quote);
const literalT = fc.oneof(intT, strT);
const fieldT: fc.Arbitrary<string[]> = fc.oneof(
  fc.array(identT, { minLength: 1, maxLength: 3 }).map((ps) => ps.flatMap((p, i) => (i === 0 ? [p] : ['.', p]))),
  fc.tuple(fc.constantFrom('header', 'query', 'has_header'), strT).map(([f, s]) => [f, '(', s, ')']),
);
const operandT: fc.Arbitrary<string[]> = fc.oneof(fieldT, literalT.map((l) => [l]));
const listT = (max: number): fc.Arbitrary<string[]> =>
  fc.array(literalT, { minLength: 1, maxLength: max }).map((ls) => ['[', ...ls.flatMap((l, i) => (i === 0 ? [l] : [',', l])), ']']);
const leafT: fc.Arbitrary<string[]> = fc.oneof(
  fc.tuple(operandT, fc.constantFrom(...CMP), operandT).map(([a, op, b]) => cat(a, [op], b)),
  fc.tuple(operandT, listT(4)).map(([a, l]) => cat(a, ['in'], l)),
);
const paren = (p: string[]): string[] => cat(['('], p, [')']);

function predT(levels: number): fc.Arbitrary<string[]> {
  let arb = leafT;
  for (let i = 0; i < levels; i++) {
    const inner = arb;
    const join = (word: string) =>
      fc.array(inner, { minLength: 2, maxLength: 3 }).map((ps) => ps.flatMap((p, k) => (k === 0 ? paren(p) : [word, ...paren(p)])));
    arb = fc.oneof(
      { weight: 3, arbitrary: leafT },
      { weight: 1, arbitrary: join('and') },
      { weight: 1, arbitrary: join('or') },
      { weight: 1, arbitrary: inner.map((p) => cat(['not'], paren(p))) },
      {
        weight: 1,
        arbitrary: fc
          .tuple(fc.constantFrom('after', 'before'), inner, fc.constantFrom('0', '100', '2000', '60000'))
          .map(([dir, p, n]) => cat([dir, '('], p, [',', 'within', n, 'ms', ')'])),
      },
    );
  }
  return arb;
}

const edgesT = fc
  .uniqueArray(fc.integer({ min: 0, max: 500 }), { minLength: 1, maxLength: 8 })
  .map((es) => ['[', ...[...es].sort((a, b) => a - b).flatMap((e, i) => (i === 0 ? [String(e)] : [',', String(e)])), ']']);
const aggT: fc.Arbitrary<string[]> = fc.oneof(
  fc.constantFrom('count', 'exists').map((fn) => [fn, '(', ')']),
  fc.tuple(fc.constantFrom('min', 'max', 'p50', 'p95'), fieldT).map(([fn, f]) => cat([fn, '('], f, [')'])),
);
const pickT = fc.tuple(fc.constantFrom('first', 'last'), fieldT).map(([p, f]) => cat([p, '.'], f));
const outputT: fc.Arbitrary<string[]> = fc.oneof(
  fc.tuple(aggT, edgesT).map(([a, e]) => cat(a, ['in', 'buckets'], e)),
  aggT.map((a) => cat(a, ['as', 'bool'])),
  fc.tuple(pickT, pickT).map(([a, b]) => cat(['same', '('], a, [','], b, [')', 'as', 'bool'])),
  fc.tuple(pickT, identT).map(([p, d]) => cat(p, ['as', 'dict', '(', d, ')'])),
);
const groupT = fc.tuple(fieldT, listT(7)).map(([f, l]) => cat(['group', 'by'], f, ['in'], l));

/** A string derived from §5.1, within the limits the parser adds (probe length, at most 7 groups, sorted edges). */
const derivedProbe: fc.Arbitrary<string[]> = fc
  .tuple(
    fc.constantFrom('requests', 'lines'),
    fc.option(predT(2), { nil: undefined }),
    fc.option(groupT, { nil: undefined }),
    outputT,
  )
  .map(([src, where, group, out]) => cat(['from', src], where ? ['where', ...where] : [], group ?? [], ['return'], out))
  .filter((t) => t.join(' ').length <= 1500);

describe('closed grammar (P-1): what the grammar derives, the parser accepts', () => {
  it('the reference recogniser agrees with the documented grammar on hand-written probes', () => {
    const yes = [
      'from requests return exists() as bool',
      'from lines where a == 1 return count() in buckets [0, 1, 5]',
      'from requests where not (a == 1 or b != "x") and after(c in [1, 2], within 2000 ms) return same(first.a.b, last.header("x")) as bool',
      'from requests where has_header("x") == 0 group by kind in ["a", "b"] return p95(duration_ms) in buckets [0, 10]',
      'from requests return last.endpoint as dict(endpoints)',
      'from requests where let == for return exists() as bool',
    ];
    const no = [
      '',
      'from requests',
      'from requests return count()',
      'from requests return count() in buckets []',
      'from requests return first.a as string',
      'from requests where a == 1 return exists() as bool return exists() as bool',
      'from requests group by a in [] return exists() as bool',
    ];
    for (const t of yes) expect(derives(tokensOf(t)), t).toBe(true);
    for (const t of no) expect(derives(tokensOf(t)), t).toBe(false);
    // Foreign characters are not matched by `tokensOf`, so these are spelled out token by token.
    const base = tokensOf('from requests where a == 1 return exists() as bool');
    expect(derives(base)).toBe(true);
    for (const foreign of [['let', 'x', '=', '1'], ['a', '+', '1'], [';'], ['$', 'x'], ['`'], ['{', '}']]) {
      expect(derives([...base, ...foreign]), foreign.join(' ')).toBe(false);
      expect(derives([...base.slice(0, 4), ...foreign, ...base.slice(4)]), foreign.join(' ')).toBe(false);
    }
  });

  it('accepts every string derived from the grammar, including field names such as let, for, map and concat', async () => {
    await fc.assert(
      fc.property(derivedProbe, (tokens) => {
        expect(derives(tokens), tokens.join(' ')).toBe(true);
        expect(parses(tokens), tokens.join(' ')).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

// ---- 3. nothing outside the grammar --------------------------------------------------------------------

const edit = (tokens: string[], kind: number, pos: number, token: string): string[] => {
  const at = tokens.length === 0 ? 0 : pos % (tokens.length + (kind === 0 ? 1 : 0));
  const out = [...tokens];
  if (kind === 0) out.splice(at, 0, token);
  else if (kind === 1) out.splice(at, 1);
  else if (kind === 2) out.splice(at, 1, token);
  else if (at + 1 < out.length) [out[at], out[at + 1]] = [out[at + 1] as string, out[at] as string];
  return out;
};

describe('closed grammar (P-1): what the grammar does not derive, the parser refuses', () => {
  it('accepts nothing the grammar does not derive, however a valid probe is damaged with foreign tokens', async () => {
    await fc.assert(
      fc.property(
        derivedProbe,
        fc.array(fc.tuple(fc.nat(3), fc.nat(1000), fc.constantFrom(...VOCABULARY)), { minLength: 1, maxLength: 3 }),
        (base, edits) => {
          const tokens = edits.reduce((t, [kind, pos, token]) => edit(t, kind, pos, token), base);
          if (parses(tokens)) expect(derives(tokens), tokens.join(' ')).toBe(true);
          if (tokens.some((t) => FOREIGN_SYMBOLS.includes(t))) expect(parses(tokens), tokens.join(' ')).toBe(false);
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('accepts nothing the grammar does not derive in a random stream of tokens', async () => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom(...VOCABULARY), { minLength: 1, maxLength: 16 }), (tokens) => {
        if (parses(tokens)) expect(derives(tokens), tokens.join(' ')).toBe(true);
        if (tokens.some((t) => FOREIGN_SYMBOLS.includes(t))) expect(parses(tokens), tokens.join(' ')).toBe(false);
      }),
      { numRuns: 3000 },
    );
  });

  it('refuses the constructs of a real language wherever they are inserted into a probe', () => {
    const constructs: string[][] = [
      ['let', 'x', '=', '1'],
      ['var', 'x', '=', '"a"', ';'],
      ['for', 'x', 'in', '[', '1', ',', '2', ']'],
      ['for', 'each', 'row', 'in', 'requests'],
      ['while', '(', 'a', ')', '{', '}'],
      ['x', '+', '1'],
      ['"a"', '+', '"b"'],
      ['a', '-', 'b'],
      ['concat', '(', 'a', ',', 'b', ')'],
      ['map', '(', 'f', ',', 'a', ')'],
      ['select', 'status'],
      ['substr', '(', 'a', ',', '1', ',', '2', ')'],
      ['regex', '(', 'a', ',', '"x"', ')'],
      ['return', 'field'],
      ['return', 'a'],
      ['$', 'x'],
      ['`', 'x', '`'],
      [';'],
      ['{', '}'],
      ["'x'"],
      ['a', '&&', 'b'],
      ['a', '||', 'b'],
      ['!', 'a'],
      ['a', '?', 'b', ':', 'c'],
      ['if', '(', 'a', ')', 'b', 'else', 'c'],
      ['x', '=>', 'x'],
      ['a', 'contains', '"x"'],
      ['a', 'like', '"x%"'],
      ['as', 'string'],
      ['as', 'dict', '(', ')'],
    ];
    const bases = [
      'from requests where status == 401 return count() in buckets [0, 1, 5]',
      'from lines where kind == "login" and after(status >= 500, within 2000 ms) group by kind in ["a", "b"] return exists() as bool',
      'from requests return same(first.header("cookie"), last.header("cookie")) as bool',
      'from requests where not (status in [1, 2]) return p95(duration_ms) in buckets [0, 10]',
      'from requests where a == 1 return first.kind as dict(kinds)',
    ].map(tokensOf);

    let inserted = 0;
    for (const base of bases) {
      expect(parses(base), base.join(' ')).toBe(true);
      for (const construct of constructs) {
        for (let at = 0; at <= base.length; at++) {
          const tokens = [...base.slice(0, at), ...construct, ...base.slice(at)];
          inserted++;
          if (parses(tokens)) expect(derives(tokens), tokens.join(' ')).toBe(true);
          if (construct.some((t) => FOREIGN_SYMBOLS.includes(t))) expect(parses(tokens), tokens.join(' ')).toBe(false);
        }
      }
    }
    expect(inserted).toBeGreaterThan(2000);
  });

  it('allows only "first" and "last" before the dot of a pick: any other word, name or number is refused', () => {
    const words = [...TERMINAL_WORDS, ...FOREIGN_WORDS, 'a', 'status', 'header', 'x_1', '0', '1', '2000', '"first"', '"s"'].filter(
      (w) => w !== 'first' && w !== 'last',
    );
    for (const w of words) {
      for (const text of [
        ['from', 'requests', 'return', 'same', '(', w, '.', 'a', ',', 'last', '.', 'a', ')', 'as', 'bool'],
        ['from', 'requests', 'return', 'same', '(', 'first', '.', 'a', ',', w, '.', 'a', ')', 'as', 'bool'],
        ['from', 'requests', 'return', w, '.', 'a', 'as', 'dict', '(', 'd', ')'],
      ]) {
        expect(parses(text), text.join(' ')).toBe(false);
      }
    }
    expect(parses(tokensOf('from requests return same(first.a, last.a) as bool'))).toBe(true);
    expect(parses(tokensOf('from requests return same(last.a, first.a) as bool'))).toBe(true);
  });

  it('refuses a construct appended to or put before a complete probe', () => {
    const base = tokensOf('from requests where status == 401 return exists() as bool');
    for (const construct of [['let', 'x', '=', '1'], ['for', 'x', 'in', '[', '1', ']'], ['concat', '(', 'a', ')'], ['return', 'field'], ['map', 'f']]) {
      expect(parses([...base, ...construct]), `after: ${construct.join(' ')}`).toBe(false);
      expect(parses([...construct, ...base]), `before: ${construct.join(' ')}`).toBe(false);
    }
  });
});

// ---- 4. the words and the tree -------------------------------------------------------------------------

describe('closed grammar (P-1): the lexer reserves exactly the grammar words', () => {
  it('has a reserved word for each terminal of §5.1 and for nothing else (no let, for, map or concat)', () => {
    expect([...KEYWORDS].sort()).toEqual([...TERMINAL_WORDS].sort());
    for (const w of FOREIGN_WORDS) expect(KEYWORDS as readonly string[]).not.toContain(w);
  });
});

// The tree has exactly the nodes of the grammar. These types are written out from §5.1 and D-37; the compiler checks
// that the real ones are identical, so a new node (a binding, a loop, a string-valued output) cannot be added without
// editing this protected file.
type XSource = 'requests' | 'lines';
type XCmp = '==' | '!=' | '<' | '<=' | '>' | '>=';
type XLiteral = { kind: 'int'; value: number } | { kind: 'str'; value: string };
type XField = { kind: 'field'; form: 'path' | 'header' | 'query' | 'has_header'; schemaName: string };
type XOperand = XField | XLiteral;
type XPred =
  | { kind: 'and'; parts: XPred[] }
  | { kind: 'or'; parts: XPred[] }
  | { kind: 'not'; inner: XPred }
  | { kind: 'cmp'; op: XCmp; left: XOperand; right: XOperand }
  | { kind: 'in'; operand: XOperand; values: XLiteral[] }
  | { kind: 'window'; dir: 'after' | 'before'; inner: XPred; withinMs: number };
type XGroup = { by: XField; values: XLiteral[] };
type XAgg = { kind: 'count' } | { kind: 'exists' } | { kind: 'stat'; fn: 'min' | 'max' | 'p50' | 'p95'; field: XField };
type XPicked = { pick: 'first' | 'last'; field: XField };
type XOutput =
  | { kind: 'agg-buckets'; agg: XAgg; edges: number[] }
  | { kind: 'agg-bool'; agg: XAgg }
  | { kind: 'same'; a: XPicked; b: XPicked }
  | { kind: 'pick-dict'; picked: XPicked; dict: string };
type XAst = { source: XSource; where?: XPred; group?: XGroup; output: XOutput };

/** An exhaustive visitor: the `never` default makes the compiler fail when a union gains a member, and it throws at run time. */
function nodeKinds(ast: Ast): Set<string> {
  const seen = new Set<string>();
  const never = (x: never): never => {
    throw new Error(`a node the grammar does not have: ${JSON.stringify(x)}`);
  };
  const literal = (l: Literal): void => {
    seen.add(`literal:${l.kind}`);
    if (l.kind !== 'int' && l.kind !== 'str') never(l);
  };
  const operand = (o: Operand): void => {
    switch (o.kind) {
      case 'field':
        seen.add(`field:${o.form}`);
        return;
      case 'int':
      case 'str':
        return literal(o);
      default:
        return never(o);
    }
  };
  const pred = (p: Pred): void => {
    seen.add(`pred:${p.kind}`);
    switch (p.kind) {
      case 'and':
      case 'or':
        return p.parts.forEach(pred);
      case 'not':
        return pred(p.inner);
      case 'cmp':
        operand(p.left);
        return operand(p.right);
      case 'in':
        operand(p.operand);
        return p.values.forEach(literal);
      case 'window':
        return pred(p.inner);
      default:
        return never(p);
    }
  };
  const agg = (a: Agg): void => {
    seen.add(`agg:${a.kind}`);
    switch (a.kind) {
      case 'count':
      case 'exists':
        return;
      case 'stat':
        return operand(a.field);
      default:
        return never(a);
    }
  };
  const picked = (p: Picked): void => operand(p.field);
  const output = (o: Output): void => {
    seen.add(`output:${o.kind}`);
    switch (o.kind) {
      case 'agg-buckets':
      case 'agg-bool':
        return agg(o.agg);
      case 'same':
        picked(o.a);
        return picked(o.b);
      case 'pick-dict':
        return picked(o.picked);
      default:
        return never(o);
    }
  };
  if (ast.where) pred(ast.where);
  if (ast.group) {
    operand(ast.group.by);
    ast.group.values.forEach(literal);
  }
  output(ast.output);
  return seen;
}

const NODE_KINDS = [
  'literal:int', 'literal:str', 'field:path', 'field:header', 'field:query', 'field:has_header',
  'pred:and', 'pred:or', 'pred:not', 'pred:cmp', 'pred:in', 'pred:window',
  'agg:count', 'agg:exists', 'agg:stat',
  'output:agg-buckets', 'output:agg-bool', 'output:same', 'output:pick-dict',
];

describe('closed grammar (P-1): the syntax tree has the nodes of the grammar and no others', () => {
  it('is identical to the tree written out from §5.1 and D-37', () => {
    expectTypeOf<Source>().toEqualTypeOf<XSource>();
    expectTypeOf<CmpOp>().toEqualTypeOf<XCmp>();
    expectTypeOf<Literal>().toEqualTypeOf<XLiteral>();
    expectTypeOf<FieldRef>().toEqualTypeOf<XField>();
    expectTypeOf<Operand>().toEqualTypeOf<XOperand>();
    expectTypeOf<Pred>().toEqualTypeOf<XPred>();
    expectTypeOf<Group>().toEqualTypeOf<XGroup>();
    expectTypeOf<Agg>().toEqualTypeOf<XAgg>();
    expectTypeOf<Stat>().toEqualTypeOf<'min' | 'max' | 'p50' | 'p95'>();
    expectTypeOf<Pick>().toEqualTypeOf<'first' | 'last'>();
    expectTypeOf<Picked>().toEqualTypeOf<XPicked>();
    expectTypeOf<Output>().toEqualTypeOf<XOutput>();
    expectTypeOf<Ast>().toEqualTypeOf<XAst>();
  });

  it('has no output that is text: a probe answers with a boolean or an index, and the answer type has no string', () => {
    expectTypeOf<OutputShape['kind']>().toEqualTypeOf<'bool' | 'buckets' | 'dict' | 'grouped'>();
    expectTypeOf<AnswerValue>().toEqualTypeOf<boolean | number | number[]>();
  });

  it('yields only the kinds above for every parsed probe, and the visitor reaches all of them', async () => {
    const all = new Set<string>();
    await fc.assert(
      fc.property(derivedProbe, (tokens) => {
        const kinds = nodeKinds(parseProbe(tokens.join(' ')));
        for (const k of kinds) {
          expect(NODE_KINDS, k).toContain(k);
          all.add(k);
        }
      }),
      { numRuns: 500 },
    );
    expect([...all].sort()).toEqual([...NODE_KINDS].sort());
  });

  it('the visitor rejects a node the grammar does not have', () => {
    const foreign = { source: 'requests', output: { kind: 'let', name: 'x' } } as unknown as Ast;
    expect(() => nodeKinds(foreign)).toThrow('a node the grammar does not have');
    const loop = { source: 'requests', where: { kind: 'for', over: [] }, output: { kind: 'agg-bool', agg: { kind: 'exists' } } } as unknown as Ast;
    expect(() => nodeKinds(loop)).toThrow('a node the grammar does not have');
  });
});
