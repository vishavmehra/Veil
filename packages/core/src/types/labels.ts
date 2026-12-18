// technical-doc §3.1: Labels, fields and records.

/** technical-doc §3.1 */
export type Label = 'public' | 'secret' | 'sealed';

/** technical-doc §3.1 */
export type FieldType =
  | { kind: 'int'; min: number; max: number }
  | { kind: 'ms' } // non-negative duration or offset
  | { kind: 'dict'; dict: string } // value must be an entry of a named dictionary
  | { kind: 'opaque' }; // comparable for equality only

/** technical-doc §3.1 */
export interface FieldSpec {
  name: string; // e.g. "status", "header.authorization"
  type: FieldType;
  label: Label;
}

/** technical-doc §3.1 */
export interface Schema {
  id: string; // e.g. "har/1"
  source: 'requests' | 'lines';
  fields: FieldSpec[];
  dictionaries: Record<string, string[]>; // approved output vocabularies
}

/** technical-doc §3.1. A parsed record. Exists only in the browser. */
export type RecordRow = Record<string, number | string | null>;
