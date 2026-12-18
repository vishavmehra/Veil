// Probe evaluation (technical-doc §5.4, probe-language §8.3). Runs in the browser worker only; the backend never
// imports it (lint wall, constraints §12.1). The evaluator is total over schema-valid rows (D-30): empty sets, missing
// values and out-of-range values have defined results, so data cannot make it fail. The one throw is the shape check.
import { MAX_BUCKETS, MAX_GROUPS } from '../config';
import type { AnswerValue } from '../types/answer';
import type { RecordRow, Schema } from '../types/labels';
import type { OutputShape, TypedProbe } from '../types/probe';
import type { Agg, Ast, Group, Output, Picked, Stat } from './ast';
import { exhaustive } from './exhaustive';
import { cellOf, matchAll, sortByStart, startOf } from './match';

const MAX_DICT_OUTPUT = 16; // CONFIG-GAP: probe-language §4.2 "capped at 16 for output"; not in config-thresholds.md.

// >>> PROTECTED P-7: output-shape check. See docs/constraints.md §3. Do not edit without owner approval.
/**
 * Raised when an answer does not fit its declared shape. Messages are fixed text: they never mention the value,
 * because a message that depended on data would be a channel (constraints §5). Nothing is released.
 */
export class ShapeError extends Error {
  readonly shape: OutputShape['kind'];

  constructor(shape: OutputShape['kind'], reason: string) {
    super(`output does not match its shape (${shape}): ${reason}`);
    this.name = 'ShapeError';
    this.shape = shape;
  }
}

/** What the shape check needs besides the shape: the dictionaries, and how many groups the probe lists plus "other". */
export interface ShapeEnv {
  schema: Schema;
  groups: number;
}

/** How many distinct values a scalar shape may release; 0 when the shape is malformed (nothing then passes). */
function valueCount(shape: OutputShape, env: ShapeEnv): number {
  switch (shape.kind) {
    case 'bool':
      return 2;
    case 'buckets':
      return shape.edges.length >= 1 && shape.edges.length <= MAX_BUCKETS ? shape.edges.length : 0;
    case 'dict': {
      const entries = Object.hasOwn(env.schema.dictionaries, shape.dict) ? env.schema.dictionaries[shape.dict] : undefined;
      const size = entries === undefined ? 0 : entries.length;
      return size <= MAX_DICT_OUTPUT ? size : 0;
    }
    case 'grouped':
      return 0; // grouping does not nest
    default:
      return exhaustive(shape);
  }
}

function isIndex(value: unknown, count: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count;
}

/**
 * P-7. Nothing leaves unless it is a boolean, an integer index inside the shape's range, or (grouped) an array of
 * exactly `env.groups` such indices. Throws `ShapeError` otherwise.
 */
export function checkShape(shape: OutputShape, value: AnswerValue, env: ShapeEnv): void {
  if (shape.kind === 'bool') {
    if (typeof value !== 'boolean') throw new ShapeError('bool', 'expected a boolean');
    return;
  }
  if (shape.kind === 'grouped') {
    const groups = shape.groups;
    if (!Array.isArray(value) || groups !== env.groups || groups < 1 || groups > MAX_GROUPS || value.length !== groups) {
      throw new ShapeError('grouped', 'expected one index per group');
    }
    const count = valueCount(shape.inner, env);
    for (let i = 0; i < groups; i++) {
      if (!isIndex(value[i], count)) throw new ShapeError('grouped', 'a group index is out of range');
    }
    return;
  }
  if (!isIndex(value, valueCount(shape, env))) throw new ShapeError(shape.kind, 'expected an index inside the range');
}
// <<< PROTECTED P-7

/** Largest `i` with `edges[i] <= x`; values below the first edge fall in bucket 0 (D-30, technical-doc §5.4). */
function bucketIndex(x: number, edges: readonly number[]): number {
  for (let i = edges.length - 1; i > 0; i--) {
    if ((edges[i] ?? Number.POSITIVE_INFINITY) <= x) return i;
  }
  return 0;
}

function numbersOf(rows: readonly RecordRow[], field: string): number[] {
  const out: number[] = [];
  for (const row of rows) {
    const v = cellOf(row, field);
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** Nearest-rank percentile on integers: the value at rank ceil(n * p / 100). `xs` is non-empty and ascending. */
function nearestRank(xs: readonly number[], p: number): number {
  const rank = Math.floor((xs.length * p + 99) / 100);
  return xs[Math.max(rank, 1) - 1] ?? 0;
}

function statistic(fn: Stat, xs: readonly number[]): number {
  if (xs.length === 0) return 0; // a statistic of an empty set maps to 0 (D-30)
  const sorted = [...xs].sort((a, b) => a - b);
  switch (fn) {
    case 'min':
      return sorted[0] ?? 0;
    case 'max':
      return sorted[sorted.length - 1] ?? 0;
    case 'p50':
      return nearestRank(sorted, 50);
    case 'p95':
      return nearestRank(sorted, 95);
    default:
      return exhaustive(fn);
  }
}

function aggNumber(agg: Agg, rows: readonly RecordRow[]): number {
  switch (agg.kind) {
    case 'count':
      return rows.length;
    case 'exists':
      return rows.length > 0 ? 1 : 0;
    case 'stat':
      return statistic(agg.fn, numbersOf(rows, agg.field.schemaName));
    default:
      return exhaustive(agg);
  }
}

function aggBool(agg: Agg, rows: readonly RecordRow[]): boolean {
  return agg.kind === 'stat' ? numbersOf(rows, agg.field.schemaName).length > 0 : rows.length > 0;
}

function picked(p: Picked, rows: readonly RecordRow[]): number | string | null {
  const row = p.pick === 'first' ? rows[0] : rows[rows.length - 1];
  return row === undefined ? null : cellOf(row, p.field.schemaName);
}

/** The dictionary of the picked field: the one the schema declares for it, else the one the probe names. */
// The answer indexes the OUTPUT dictionary named in the probe (its size is what the shape check and cost use);
// a value not in it maps to 0. Using the field's own dictionary could exceed the shape (bug found by contract tests).
function dictionaryOf(_p: Picked, name: string, schema: Schema): readonly string[] {
  return Object.hasOwn(schema.dictionaries, name) ? (schema.dictionaries[name] ?? []) : [];
}

/** One group's (or the whole file's) answer, as a boolean or an index. */
function scalarOf(out: Output, rows: readonly RecordRow[], schema: Schema): boolean | number {
  switch (out.kind) {
    case 'agg-buckets':
      return bucketIndex(aggNumber(out.agg, rows), out.edges);
    case 'agg-bool':
      return aggBool(out.agg, rows);
    case 'same': {
      const a = picked(out.a, rows);
      const b = picked(out.b, rows);
      return a !== null && b !== null && a === b; // null-safe: a missing value is never "the same"
    }
    case 'pick-dict': {
      const value = picked(out.picked, rows);
      // Index 0 is reserved for "no match or not in the dictionary" (technical-doc §5.1).
      return typeof value === 'string' ? Math.max(dictionaryOf(out.picked, out.dict, schema).indexOf(value), 0) : 0;
    }
    default:
      return exhaustive(out);
  }
}

function groupIndex(row: RecordRow, group: Group): number {
  const value = cellOf(row, group.by.schemaName);
  const i = value === null ? -1 : group.values.findIndex((l) => l.value === value);
  return i === -1 ? group.values.length : i; // "other" is always last
}

function compute(ast: Ast, rows: readonly RecordRow[], schema: Schema): AnswerValue {
  const group = ast.group;
  if (group === undefined) return scalarOf(ast.output, rows, schema);
  const parts: RecordRow[][] = Array.from({ length: group.values.length + 1 }, () => []);
  for (const row of rows) parts[groupIndex(row, group)]?.push(row);
  return parts.map((part) => {
    const v = scalarOf(ast.output, part, schema);
    return typeof v === 'boolean' ? (v ? 1 : 0) : v;
  });
}

/**
 * Answer a typed probe over parsed records. Rows are sorted by start time (stable), the `where` predicate selects
 * matches, grouping partitions them, and the shape check runs last (P-7). Input rows are never modified.
 */
export function evaluate(typed: TypedProbe, rows: readonly RecordRow[], schema: Schema): AnswerValue {
  const sorted = sortByStart(rows);
  const where = typed.ast.where;
  const hits = where === undefined ? undefined : matchAll(where, sorted, sorted.map(startOf));
  const matches = hits === undefined ? sorted : sorted.filter((_, i) => hits[i] === true);
  const value = compute(typed.ast, matches, schema);
  const groups = typed.ast.group === undefined ? 0 : typed.ast.group.values.length + 1;
  checkShape(typed.shape, value, { schema, groups });
  return value;
}
