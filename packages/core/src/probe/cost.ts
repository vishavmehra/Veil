// Cost formula (technical-doc §5.2, probe-language §5.3). Protected logic P-5: cost is at least
// ceil(log2(number of possible outputs)) for every non-Public result. Which results may leave at all is the
// release rule's job (gate/decide.ts, P-3); this file only prices a shape.
import { COST_EXISTS_BITS, COST_PUBLIC_BITS, COST_SAME_BITS, MAX_GROUPS } from '../config';
import { assertNever, ProbeError } from '../errors';
import type { Label, Schema } from '../types/labels';
import type { OutputShape, TypedProbe } from '../types/probe';

/** ceil(log2(n)) for n >= 1, in exact integer arithmetic. */
export function bitsFor(n: number): number {
  let bits = 0;
  while (2 ** bits < n) bits++;
  return bits;
}

/** The dictionary's entries, or undefined. Own properties only: names come from probe text. */
export function dictionary(dictionaries: Schema['dictionaries'], name: string): string[] | undefined {
  return Object.hasOwn(dictionaries, name) ? dictionaries[name] : undefined;
}

/** How many distinct answers a shape can produce. A dict index adds 0 for "no match or not in dictionary". */
export function countOutputs(shape: OutputShape, dictionaries: Schema['dictionaries']): number {
  switch (shape.kind) {
    case 'bool':
      return 2;
    case 'buckets':
      return shape.edges.length;
    case 'dict':
      return (dictionary(dictionaries, shape.dict)?.length ?? 0) + 1;
    case 'grouped':
      return countOutputs(shape.inner, dictionaries) ** shape.groups;
    default:
      return assertNever(shape);
  }
}

/**
 * Worst-case bits for releasing a result of this label and shape. Public is free. Otherwise:
 * exists/same as bool = 1; k buckets = ceil(log2(k)); dict = ceil(log2(entries + 1));
 * grouped = groups x inner (listed groups plus "other"). More than MAX_GROUPS groups is refused.
 */
export function costBits(
  label: Label,
  shape: OutputShape,
  declassifier: TypedProbe['declassifier'],
  dictionaries: Schema['dictionaries'],
): number {
  if (shape.kind === 'grouped' && shape.groups > MAX_GROUPS) {
    throw new ProbeError(
      'too-many-outputs',
      `${shape.groups} groups; at most ${MAX_GROUPS} including "other"`,
    );
  }
  return label === 'public' ? COST_PUBLIC_BITS : shapeBits(shape, declassifier, dictionaries);
}

function shapeBits(
  shape: OutputShape,
  declassifier: TypedProbe['declassifier'],
  dictionaries: Schema['dictionaries'],
): number {
  switch (shape.kind) {
    case 'bool':
      return declassifier === 'same' ? COST_SAME_BITS : COST_EXISTS_BITS;
    case 'buckets':
    case 'dict':
      return bitsFor(countOutputs(shape, dictionaries));
    case 'grouped':
      return shape.groups * shapeBits(shape.inner, declassifier, dictionaries);
    default:
      return assertNever(shape);
  }
}
