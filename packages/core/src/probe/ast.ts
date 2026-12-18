// Probe syntax tree for the grammar in technical-doc §5.1, with the clarifications of decision D-37.
// Shared contract between parser (produces it), typer (labels it) and evaluator (walks it).
// Changing this file changes all three; treat it as part of protected logic P-1.

export type Source = 'requests' | 'lines';

export type CmpOp = '==' | '!=' | '<' | '<=' | '>' | '>=';

export type Literal = { kind: 'int'; value: number } | { kind: 'str'; value: string };

/**
 * A field reference as written. `schemaName` is the resolved schema field name (D-37):
 * `a.b` -> "a.b"; `header("X")` -> "header.x"; `query("x")` -> "query.x"; `has_header("X")` -> "has_header.x".
 */
export interface FieldRef {
  kind: 'field';
  form: 'path' | 'header' | 'query' | 'has_header';
  schemaName: string;
}

export type Operand = FieldRef | Literal;

export type Pred =
  | { kind: 'and'; parts: Pred[] }
  | { kind: 'or'; parts: Pred[] }
  | { kind: 'not'; inner: Pred }
  | { kind: 'cmp'; op: CmpOp; left: Operand; right: Operand }
  | { kind: 'in'; operand: Operand; values: Literal[] }
  | { kind: 'window'; dir: 'after' | 'before'; inner: Pred; withinMs: number };

/** `group by f in [...]`: at most 7 listed values; an implicit "other" group is always added. */
export interface Group {
  by: FieldRef;
  values: Literal[];
}

export type Stat = 'min' | 'max' | 'p50' | 'p95';

export type Agg = { kind: 'count' } | { kind: 'exists' } | { kind: 'stat'; fn: Stat; field: FieldRef };

export type Pick = 'first' | 'last';

export interface Picked {
  pick: Pick;
  field: FieldRef;
}

export type Output =
  | { kind: 'agg-buckets'; agg: Agg; edges: number[] }
  | { kind: 'agg-bool'; agg: Agg }
  | { kind: 'same'; a: Picked; b: Picked }
  | { kind: 'pick-dict'; picked: Picked; dict: string };

export interface Ast {
  source: Source;
  where?: Pred;
  group?: Group;
  output: Output;
}
