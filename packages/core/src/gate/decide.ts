// The gate decision (technical-doc §5.3, D-32). Protected logic P-3 (release rule) and P-4: `decide` takes
// no record data, so its answer can depend only on the probe text, the schema in force and the balances.
import { COST_PUBLIC_BITS } from '../config';
import { assertNever, ProbeError } from '../errors';
import { exceeds, type Accounts } from '../ledger/ledger';
import { parseProbe } from '../probe/parser';
import { typeProbe } from '../probe/typer';
import type { Schema } from '../types/labels';
import type { GateDecision, Probe, RefusalRule, TypedProbe } from '../types/probe';

const refuse = (rule: RefusalRule, detail: string): GateDecision => ({ kind: 'refuse', rule, detail });

/**
 * Fixed order (P-14 up to the budget step): verify -> parse -> type -> release rule -> budget on both the
 * ticket and the relationship account. Charging is the caller's next step (ledger `charge`).
 */
export function decide(
  probe: Probe,
  schema: Schema,
  accounts: Accounts,
  verifySig: (probe: Probe) => boolean,
): GateDecision {
  if (!verifySig(probe)) return refuse('bad-signature', 'the probe signature does not verify');
  for (const a of [accounts.ticket, accounts.relationship]) {
    if (a.partner !== probe.sender)
      throw new Error('decide: the accounts belong to another partner than the sender');
  }
  let typed: TypedProbe;
  try {
    typed = typeProbe(probe, parseProbe(probe.text), schema);
  } catch (e) {
    if (e instanceof ProbeError) return refuse(e.rule, e.detail);
    throw e;
  }
  const decision = releaseRule(typed);
  if (decision.kind === 'refuse') return decision;
  if (exceeds(accounts.ticket, decision.costBits) || exceeds(accounts.relationship, decision.costBits)) {
    return refuse('budget-exceeded', `the probe costs ${decision.costBits} bits, more than the budget left`);
  }
  return decision;
}

// >>> PROTECTED P-3: release rule. See docs/constraints.md §3. Do not edit without owner approval.
/** Only exists, same and bucketed count release Secret-derived results; Sealed is always refused. */
const DECLASSIFIERS: readonly TypedProbe['declassifier'][] = ['exists', 'same', 'bucketed-count'];

export function releaseRule(typed: TypedProbe): GateDecision {
  switch (typed.resultLabel) {
    case 'public':
      return { kind: 'release', costBits: COST_PUBLIC_BITS };
    case 'secret':
      return DECLASSIFIERS.includes(typed.declassifier)
        ? { kind: 'release', costBits: typed.costBits }
        : refuse(
            'no-declassifier',
            'a Secret-derived result leaves only as exists(), same(...) or count() in buckets',
          );
    case 'sealed':
      return refuse('sealed-dependency', 'the result depends on a Sealed field');
    default:
      return assertNever(typed.resultLabel);
  }
}
// <<< PROTECTED P-3
