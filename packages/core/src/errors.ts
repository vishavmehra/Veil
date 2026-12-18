// CLAUDE.md §4.1: errors in core are typed (`ProbeError` with a `RefusalRule`), never bare strings.
// technical-doc §6: `parseProbe` throws `ProbeError` with a `RefusalRule`.
import type { RefusalRule } from './types/probe';

/**
 * DOC-GAP: the docs name `ProbeError` but give no shape. `rule` and `detail` mirror the `refuse` arm of
 * `GateDecision` (technical-doc §3.2). `detail` must be written from probe text and schema only
 * (constraints §5: refusals never depend on data).
 */
export class ProbeError extends Error {
  readonly rule: RefusalRule;
  readonly detail: string;

  constructor(rule: RefusalRule, detail: string) {
    super(`${rule}: ${detail}`);
    this.name = 'ProbeError';
    this.rule = rule;
    this.detail = detail;
  }
}

/** Exhaustiveness check for `switch` over a union (CLAUDE.md §4.1). Reaching it at run time is a bug. */
export function assertNever(value: never): never {
  throw new Error(`unreachable: ${JSON.stringify(value)}`);
}
