// A backend-safe repeat of the output-shape check (technical-doc §4.1: `gate.recordAnswer` validates shape and
// range; flow §9: "Shape mismatch ... again in backend"). The browser's own check (P-7) lives in the evaluator, which
// the backend must never import, so this is a small pure twin: same ranges, no rows, no throw.
import { MAX_BUCKETS, MAX_GROUPS } from '../config';
import type { AnswerValue } from '../types/answer';
import type { Schema } from '../types/labels';
import type { OutputShape } from '../types/probe';

const MAX_DICT_OUTPUT = 16; // CONFIG-GAP: same cap the evaluator uses (probe-language §4.2); not in config-thresholds.md.

const isIndex = (v: unknown, count: number): boolean =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < count;

/** How many distinct indices a scalar shape allows; 0 for a malformed shape, so nothing passes. */
function scalarCount(shape: OutputShape, dictionaries: Schema['dictionaries']): number {
  switch (shape.kind) {
    case 'bool':
      return 2;
    case 'buckets':
      return shape.edges.length >= 1 && shape.edges.length <= MAX_BUCKETS ? shape.edges.length : 0;
    case 'dict': {
      const entries = Object.hasOwn(dictionaries, shape.dict) ? dictionaries[shape.dict] : undefined;
      return entries !== undefined && entries.length <= MAX_DICT_OUTPUT ? entries.length : 0;
    }
    case 'grouped':
      return 0; // grouping does not nest
  }
}

/**
 * True only for a boolean, an index inside the shape's range, or (grouped) exactly one such index per group
 * (a grouped bool is an array of 0/1 indices, as the evaluator produces it).
 */
export function valueFitsShape(
  shape: OutputShape,
  value: AnswerValue,
  dictionaries: Schema['dictionaries'],
): boolean {
  if (shape.kind === 'bool') return typeof value === 'boolean';
  if (shape.kind === 'grouped') {
    if (
      !Array.isArray(value) ||
      shape.groups < 1 ||
      shape.groups > MAX_GROUPS ||
      value.length !== shape.groups
    ) {
      return false;
    }
    const count = scalarCount(shape.inner, dictionaries);
    return value.every((v) => isIndex(v, count));
  }
  return isIndex(value, scalarCount(shape, dictionaries));
}
