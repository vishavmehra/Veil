// Row selection for the evaluator: field access, comparisons and the `where` predicate, including sequence
// conditions (technical-doc §5.4, probe-language §3). Total over schema-valid rows (D-30): nothing here throws.
import type { RecordRow } from '../types/labels';
import type { CmpOp, Literal, Operand, Pred } from './ast';
import { exhaustive } from './exhaustive';

/** A record's value for one field. `null` means missing or invalid. */
export type Cell = number | string | null;

const START_FIELD = 'start_ms';
const HAS_HEADER = 'has_header.';
const HEADER = 'header.';

/**
 * Read a field. `has_header.x` is 1 when `header.x` is present and non-null, else 0, unless the row carries the
 * key itself (technical-doc §3.1, probe-language §2.3: presence is Public, the value is not).
 */
export function cellOf(row: RecordRow, name: string): Cell {
  if (Object.hasOwn(row, name)) return row[name] ?? null;
  if (name.startsWith(HAS_HEADER)) {
    const key = HEADER + name.slice(HAS_HEADER.length);
    const value = Object.hasOwn(row, key) ? row[key] : null;
    return value === null || value === undefined ? 0 : 1;
  }
  return null;
}

function operandCell(row: RecordRow, operand: Operand): Cell {
  return operand.kind === 'field' ? cellOf(row, operand.schemaName) : operand.value;
}

function compareNumbers(op: CmpOp, a: number, b: number): boolean {
  switch (op) {
    case '==':
      return a === b;
    case '!=':
      return a !== b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    default:
      return exhaustive(op);
  }
}

/**
 * probe-language §3.4: a missing value makes every comparison false except `!=`. Ordering is defined for
 * numbers only (the typer refuses ordering on other types); strings and mixed types compare for equality.
 */
function compare(op: CmpOp, a: Cell, b: Cell): boolean {
  if (a === null || b === null) return op === '!=';
  if (typeof a === 'number' && typeof b === 'number') return compareNumbers(op, a, b);
  if (typeof a === 'string' && typeof b === 'string') {
    if (op === '==') return a === b;
    return op === '!=' ? a !== b : false;
  }
  return op === '!=';
}

function inList(cell: Cell, values: readonly Literal[]): boolean {
  return cell !== null && values.some((v) => v.value === cell);
}

/** Start time used for sorting and windows. A record without a start time sorts last and takes part in no window. */
export function startOf(row: RecordRow): number {
  const v = row[START_FIELD];
  return typeof v === 'number' && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
}

/** Stable sort by start time (probe-language §8.3). Returns a new array; the input is not modified. */
export function sortByStart(rows: readonly RecordRow[]): RecordRow[] {
  return rows
    .map((row) => ({ row, start: startOf(row) }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .map((x) => x.row);
}

/** First index in an ascending array whose value is >= x. */
function lowerBound(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((xs[mid] ?? Number.POSITIVE_INFINITY) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index in an ascending array whose value is > x. */
function upperBound(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((xs[mid] ?? Number.POSITIVE_INFINITY) <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Sequence condition over rows sorted by start time. `after(P, within n)` holds for R when some record S with
 * P(S) started 0 < R.start - S.start <= n before it; `before` is the mirror image (probe-language §3.3). Equal start
 * times never count, which also means a record is never its own neighbour. Prefix sums make each query O(log rows).
 */
function windowHits(inner: readonly boolean[], starts: readonly number[], dir: 'after' | 'before', n: number): boolean[] {
  if (!(n > 0)) return starts.map(() => false);
  const prefix = [0];
  for (const hit of inner) prefix.push((prefix[prefix.length - 1] ?? 0) + (hit ? 1 : 0));
  return starts.map((s) => {
    const lo = dir === 'after' ? lowerBound(starts, s - n) : upperBound(starts, s);
    const hi = dir === 'after' ? lowerBound(starts, s) : upperBound(starts, s + n);
    return (prefix[Math.max(hi, lo)] ?? 0) - (prefix[lo] ?? 0) > 0;
  });
}

/** Evaluate a predicate for every row of `rows`, which must already be sorted by start time. */
export function matchAll(pred: Pred, rows: readonly RecordRow[], starts: readonly number[]): boolean[] {
  switch (pred.kind) {
    case 'and': {
      const parts = pred.parts.map((p) => matchAll(p, rows, starts));
      return rows.map((_, i) => parts.every((p) => p[i] === true));
    }
    case 'or': {
      const parts = pred.parts.map((p) => matchAll(p, rows, starts));
      return rows.map((_, i) => parts.some((p) => p[i] === true));
    }
    case 'not':
      return matchAll(pred.inner, rows, starts).map((hit) => !hit);
    case 'cmp':
      return rows.map((row) => compare(pred.op, operandCell(row, pred.left), operandCell(row, pred.right)));
    case 'in':
      return rows.map((row) => inList(operandCell(row, pred.operand), pred.values));
    case 'window':
      return windowHits(matchAll(pred.inner, rows, starts), starts, pred.dir, pred.withinMs);
    default:
      return exhaustive(pred);
  }
}
