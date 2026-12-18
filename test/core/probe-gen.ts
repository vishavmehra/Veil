// Test-only printer and fast-check generators for the probe grammar (technical-doc §5.1).
import * as fc from 'fast-check';
import { MAX_BUCKETS, MAX_GROUPS, MAX_PROBE_CHARS, MAX_WITHIN_MS } from '../../packages/core/src/config';
import type {
  Agg,
  Ast,
  CmpOp,
  FieldRef,
  Literal,
  Operand,
  Output,
  Picked,
  Pred,
} from '../../packages/core/src/probe/ast';
import { KEYWORDS } from '../../packages/core/src/probe/lexer';

// ---- printer -------------------------------------------------------------------------------------------

const printLit = (l: Literal): string =>
  l.kind === 'int' ? String(l.value) : `"${l.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const printList = (ls: Literal[]): string => `[${ls.map(printLit).join(', ')}]`;

const printField = (f: FieldRef): string =>
  f.form === 'path' ? f.schemaName : `${f.form}("${f.schemaName.slice(f.form.length + 1)}")`;

const printOperand = (o: Operand): string => (o.kind === 'field' ? printField(o) : printLit(o));

function printPred(p: Pred): string {
  switch (p.kind) {
    case 'and':
    case 'or':
      return p.parts.map(wrap).join(` ${p.kind} `);
    case 'not':
      return `not ${wrap(p.inner)}`;
    case 'cmp':
      return `${printOperand(p.left)} ${p.op} ${printOperand(p.right)}`;
    case 'in':
      return `${printOperand(p.operand)} in ${printList(p.values)}`;
    case 'window':
      return `${p.dir}(${printPred(p.inner)}, within ${p.withinMs}ms)`;
  }
}

const wrap = (p: Pred): string => (p.kind === 'and' || p.kind === 'or' ? `(${printPred(p)})` : printPred(p));

const printAgg = (a: Agg): string => (a.kind === 'stat' ? `${a.fn}(${printField(a.field)})` : `${a.kind}()`);

const printPicked = (p: Picked): string => `${p.pick}.${printField(p.field)}`;

function printOutput(o: Output): string {
  switch (o.kind) {
    case 'agg-buckets':
      return `${printAgg(o.agg)} in buckets [${o.edges.join(', ')}]`;
    case 'agg-bool':
      return `${printAgg(o.agg)} as bool`;
    case 'same':
      return `same(${printPicked(o.a)}, ${printPicked(o.b)}) as bool`;
    case 'pick-dict':
      return `${printPicked(o.picked)} as dict(${o.dict})`;
  }
}

export function printProbe(ast: Ast): string {
  const parts: string[] = ['from', ast.source];
  if (ast.where) parts.push('where', printPred(ast.where));
  if (ast.group) parts.push('group by', printField(ast.group.by), 'in', printList(ast.group.values));
  parts.push('return', printOutput(ast.output));
  return parts.join(' ');
}

// ---- generators ----------------------------------------------------------------------------------------

const RESERVED = new Set<string>([...KEYWORDS, 'header', 'query', 'has_header']);
const ident = fc.stringMatching(/^[a-z_][a-z0-9_]{0,6}$/).filter((s) => !RESERVED.has(s));
const headerName = fc.stringMatching(/^[a-z-]{1,10}$/);

const field: fc.Arbitrary<FieldRef> = fc.oneof(
  fc.array(ident, { minLength: 1, maxLength: 3 }).map((ps): FieldRef => ({
    kind: 'field',
    form: 'path',
    schemaName: ps.join('.'),
  })),
  fc
    .tuple(fc.constantFrom('header' as const, 'query' as const, 'has_header' as const), headerName)
    .map(([form, n]): FieldRef => ({ kind: 'field', form, schemaName: `${form}.${n}` })),
);

const literal: fc.Arbitrary<Literal> = fc.oneof(
  fc.nat().map((value): Literal => ({ kind: 'int', value })),
  fc.string({ maxLength: 12 }).map((value): Literal => ({ kind: 'str', value })),
);

const operand: fc.Arbitrary<Operand> = fc.oneof(field, literal);
const cmpOp = fc.constantFrom<CmpOp>('==', '!=', '<', '<=', '>', '>=');

const leafPred: fc.Arbitrary<Pred> = fc.oneof(
  fc.tuple(operand, cmpOp, operand).map(([left, op, right]): Pred => ({ kind: 'cmp', op, left, right })),
  fc
    .tuple(operand, fc.array(literal, { minLength: 1, maxLength: 4 }))
    .map(([o, values]): Pred => ({ kind: 'in', operand: o, values })),
);

/** Each compound node adds at most one level of syntactic nesting, so 3 levels stays under the cap of 6. */
function predUpTo(levels: number): fc.Arbitrary<Pred> {
  let arb = leafPred;
  for (let i = 0; i < levels; i++) {
    const inner = arb;
    const parts = fc.array(inner, { minLength: 2, maxLength: 3 });
    arb = fc.oneof(
      { weight: 3, arbitrary: leafPred },
      { weight: 1, arbitrary: parts.map((ps): Pred => ({ kind: 'and', parts: ps })) },
      { weight: 1, arbitrary: parts.map((ps): Pred => ({ kind: 'or', parts: ps })) },
      { weight: 1, arbitrary: inner.map((p): Pred => ({ kind: 'not', inner: p })) },
      {
        weight: 1,
        arbitrary: fc
          .tuple(fc.constantFrom('after' as const, 'before' as const), inner, fc.nat(MAX_WITHIN_MS))
          .map(([dir, p, withinMs]): Pred => ({ kind: 'window', dir, inner: p, withinMs })),
      },
    );
  }
  return arb;
}

const agg: fc.Arbitrary<Agg> = fc.oneof(
  fc.constant<Agg>({ kind: 'count' }),
  fc.constant<Agg>({ kind: 'exists' }),
  fc
    .tuple(fc.constantFrom('min' as const, 'max' as const, 'p50' as const, 'p95' as const), field)
    .map(([fn, f]): Agg => ({ kind: 'stat', fn, field: f })),
);

export const edgesArb = fc
  .uniqueArray(fc.nat(100_000), { minLength: 1, maxLength: MAX_BUCKETS })
  .map((es) => [...es].sort((a, b) => a - b));

const picked: fc.Arbitrary<Picked> = fc
  .tuple(fc.constantFrom('first' as const, 'last' as const), field)
  .map(([pick, f]) => ({ pick, field: f }));

const output: fc.Arbitrary<Output> = fc.oneof(
  fc.tuple(agg, edgesArb).map(([a, edges]): Output => ({ kind: 'agg-buckets', agg: a, edges })),
  agg.map((a): Output => ({ kind: 'agg-bool', agg: a })),
  fc.tuple(picked, picked).map(([a, b]): Output => ({ kind: 'same', a, b })),
  fc.tuple(picked, ident).map(([p, dict]): Output => ({ kind: 'pick-dict', picked: p, dict })),
);

const group = fc.record({
  by: field,
  values: fc.array(literal, { minLength: 1, maxLength: MAX_GROUPS - 1 }),
});

/** Syntactically valid probes (not necessarily well-typed), within the length cap. */
export const validAst: fc.Arbitrary<Ast> = fc
  .tuple(
    fc.constantFrom('requests' as const, 'lines' as const),
    fc.option(predUpTo(3), { nil: undefined }),
    fc.option(group, { nil: undefined }),
    output,
  )
  .map(([source, where, g, out]): Ast => ({
    source,
    ...(where ? { where } : {}),
    ...(g ? { group: g } : {}),
    output: out,
  }))
  .filter((ast) => printProbe(ast).length <= MAX_PROBE_CHARS);

const ILLEGAL = [
  ';',
  '$',
  '@',
  '{',
  '}',
  '=',
  '!',
  "'",
  '`',
  '-',
  '+',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '~',
  '?',
  ':',
];

/** Strings that are never valid probes. Each family is invalid by construction (see comments). */
export const invalidText: fc.Arbitrary<string> = fc.oneof(
  // A strict prefix: printed probes end in ")", "]" or "bool" with no trailing space, so a cut is incomplete.
  fc.tuple(validAst, fc.nat()).map(([ast, k]) => {
    const t = printProbe(ast);
    return t.slice(0, k % t.length);
  }),
  // A character outside the grammar before "from" or after the output (never inside a string literal).
  fc
    .tuple(validAst, fc.constantFrom(...ILLEGAL), fc.boolean())
    .map(([ast, c, front]) => (front ? `${c}${printProbe(ast)}` : `${printProbe(ast)}${c}`)),
  // A probe must begin with the keyword "from".
  fc.string().map((s) => `x ${s}`),
  validAst.map((ast) => `FROM${printProbe(ast).slice(4)}`),
  // Dropping the last " return " (output strings come only from [a-z-] names, so it is the keyword).
  validAst.map((ast) => {
    const t = printProbe(ast);
    const i = t.lastIndexOf(' return ');
    return `${t.slice(0, i)} ${t.slice(i + 8)}`;
  }),
  // Anything after a complete probe.
  validAst.map((ast) => `${printProbe(ast)} return`),
);
