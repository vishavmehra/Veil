// The schema in force for a probe, apart from the rest of the engine kernel (B-48 family, panel first-paint budget).
// The issue panel and the Inspector only need this to type a question; `engine.kernel.ts` also brings the evaluator, the
// row matcher and the file parsers. A module that reads `schemaFor` from here keeps them out of its first download.
// `engine.kernel.ts` re-exports both names, so every other importer is unchanged.
import { SCHEMAS, withOverrides } from '@veil/core';
import type { Label, Schema } from '@veil/core';

export type LabelOverrides = Readonly<Record<string, Label>>;

/** The schema in force: the named one with the owner's overrides (D-28). Unknown ids return undefined: fail closed. */
export function schemaFor(schemaId: string, overrides: LabelOverrides = {}): Schema | undefined {
  const base = Object.hasOwn(SCHEMAS, schemaId) ? SCHEMAS[schemaId] : undefined;
  return base === undefined ? undefined : withOverrides(base, overrides);
}
