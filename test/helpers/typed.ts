// Hand-built probe syntax trees and typed probes for evaluator tests. The parser and typer are written elsewhere;
// these builders only follow the AST contract in packages/core/src/probe/ast.ts.
import type { Agg, Ast, CmpOp, FieldRef, Group, Literal, Operand, Output, Pick, Pred } from '../../packages/core/src/probe/ast';
import type { OutputShape, TypedProbe } from '../../packages/core/src/types/probe';

export const field = (schemaName: string): FieldRef => ({ kind: 'field', form: 'path', schemaName });
export const header = (name: string): FieldRef => ({ kind: 'field', form: 'header', schemaName: `header.${name.toLowerCase()}` });
export const hasHeader = (name: string): FieldRef => ({
  kind: 'field',
  form: 'has_header',
  schemaName: `has_header.${name.toLowerCase()}`,
});
export const int = (value: number): Literal => ({ kind: 'int', value });
export const str = (value: string): Literal => ({ kind: 'str', value });

export const cmp = (op: CmpOp, left: Operand, right: Operand): Pred => ({ kind: 'cmp', op, left, right });
export const inList = (operand: Operand, values: Literal[]): Pred => ({ kind: 'in', operand, values });
export const and = (...parts: Pred[]): Pred => ({ kind: 'and', parts });
export const or = (...parts: Pred[]): Pred => ({ kind: 'or', parts });
export const not = (inner: Pred): Pred => ({ kind: 'not', inner });
export const after = (inner: Pred, withinMs: number): Pred => ({ kind: 'window', dir: 'after', inner, withinMs });
export const before = (inner: Pred, withinMs: number): Pred => ({ kind: 'window', dir: 'before', inner, withinMs });

export const count: Agg = { kind: 'count' };
export const exists: Agg = { kind: 'exists' };
export const stat = (fn: 'min' | 'max' | 'p50' | 'p95', f: FieldRef): Agg => ({ kind: 'stat', fn, field: f });
export const pick = (which: Pick, f: FieldRef): { pick: Pick; field: FieldRef } => ({ pick: which, field: f });

export const buckets = (agg: Agg, edges: number[]): Output => ({ kind: 'agg-buckets', agg, edges });
export const bool = (agg: Agg): Output => ({ kind: 'agg-bool', agg });

/** Wrap an AST and the shape the typer would derive for it. Labels and costs are irrelevant to evaluation. */
export function typed(ast: Ast, shape: OutputShape): TypedProbe {
  return {
    probe: { id: 'test-probe', text: '', schemaId: 'har/1', sender: 'test-org', sig: '' },
    ast,
    resultLabel: 'public',
    shape,
    declassifier: 'none',
    costBits: 0,
  };
}

/** The shape the typer would give an output, for a probe with `group` listing `groupValues` values (or none). */
export function shapeOf(output: Output, group?: Group): OutputShape {
  let inner: OutputShape;
  switch (output.kind) {
    case 'agg-buckets':
      inner = { kind: 'buckets', edges: output.edges };
      break;
    case 'agg-bool':
    case 'same':
      inner = { kind: 'bool' };
      break;
    case 'pick-dict':
      inner = { kind: 'dict', dict: output.dict };
      break;
  }
  return group === undefined ? inner : { kind: 'grouped', by: group.by.schemaName, groups: group.values.length + 1, inner };
}

/** Build a typed probe from parts, deriving the shape. */
export function probe(where: Pred | undefined, output: Output, group?: Group): TypedProbe {
  const ast: Ast = { source: 'requests', output, ...(where === undefined ? {} : { where }), ...(group === undefined ? {} : { group }) };
  return typed(ast, shapeOf(output, group));
}
