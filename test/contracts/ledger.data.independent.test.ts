// P-6 (constraints §3, technical-doc §5.6, D-30, D-32, testing.md §3.6): the ledger balance never depends on data.
// `decide` sees no rows, a charge is applied at decision time, and nothing is ever refunded, so the balance after a
// sequence of probes is a function of the probes and the budgets alone. Refunding on a failed evaluation would make it
// a function of the file as well: the counterparty could read "did evaluation fail?" off the balance for free.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decide } from '../../packages/core/src/gate/decide';
import * as ledgerModule from '../../packages/core/src/ledger/ledger';
import { charge, recordRefusal, setBudget, type Accounts } from '../../packages/core/src/ledger/ledger';
import { ShapeError, evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import type { OutputShape, GateDecision, Probe } from '../../packages/core/src/types/probe';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';
import type { RecordRow } from '../../packages/core/src/types/labels';
import { HAR_SCHEMA, SENDER, anyFile, probeOf, probeText } from './har-gen';

const AT = '2026-12-17T10:00:00.000Z';

const account = (scope: string, budgetBits: number): LedgerAccount => ({
  partner: SENDER,
  scope,
  budgetBits,
  spentBits: 0,
  entries: [],
});
const fresh = (ticket: number, relationship: number): Accounts => ({
  ticket: account('ticket:T-1', ticket),
  relationship: account('relationship', relationship),
});

interface Step {
  decision: GateDecision;
  ticket: LedgerAccount;
  relationship: LedgerAccount;
}

/** A shape the answer cannot fit, so the real evaluator raises its real `ShapeError` after the charge (P-7). */
const wrongShape = (shape: OutputShape): OutputShape =>
  shape.kind === 'bool' ? { kind: 'buckets', edges: [0] } : { kind: 'bool' };

/**
 * The full path of one probe against one file: decide, then charge (or record the refusal), then evaluate. Nothing the
 * evaluator does feeds back into the accounts, which is the property under test. `failAt` makes evaluation fail.
 */
function run(
  probes: Probe[],
  rows: readonly RecordRow[],
  failAt: ReadonlySet<number>,
  budgets: [number, number],
): Step[] {
  let accounts = fresh(budgets[0], budgets[1]);
  return probes.map((probe, i) => {
    const decision = decide(probe, HAR_SCHEMA, accounts, (p) => p.sig !== 'bad');
    if (decision.kind === 'refuse') {
      accounts = recordRefusal(accounts, probe.id, AT).accounts;
    } else {
      accounts = charge(accounts, decision.costBits, probe.id, AT).accounts;
      const typed = typeProbe(probe, parseProbe(probe.text), HAR_SCHEMA);
      const attempt = failAt.has(i) ? { ...typed, shape: wrongShape(typed.shape) } : typed;
      try {
        evaluate(attempt, rows, HAR_SCHEMA);
      } catch (e) {
        if (!(e instanceof ShapeError)) throw e; // a failed evaluation is "withheld"; the charge stands (D-30)
      }
    }
    return { decision, ticket: accounts.ticket, relationship: accounts.relationship };
  });
}

const REFUSED_TEXTS = ['', 'from', 'from requests return', 'from requests where nosuch == 1 return exists() as bool', 'x ; $'];
const probeArb = fc
  .tuple(fc.oneof({ weight: 6, arbitrary: probeText }, { weight: 1, arbitrary: fc.constantFrom(...REFUSED_TEXTS) }), fc.nat(9))
  .map(([text, n]) => probeOf(text, 'p', n === 0 ? 'bad' : 'sig'));
const sequence = fc.array(probeArb, { minLength: 1, maxLength: 14 }).map((ps) => ps.map((p, i) => ({ ...p, id: `p-${i}` })));

describe('the ledger does not depend on the file (P-6)', () => {
  it('gives the same decisions and the same entries on two unrelated files, with evaluation failing on one side only', async () => {
    await fc.assert(
      fc.property(
        sequence,
        anyFile,
        anyFile,
        fc.uniqueArray(fc.nat(13), { maxLength: 6 }),
        fc.uniqueArray(fc.nat(13), { maxLength: 6 }),
        fc.tuple(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 24 })),
        (probes, fileA, fileB, failA, failB, budgets) => {
          const a = run(probes, fileA, new Set(failA), budgets);
          const b = run(probes, fileB, new Set(failB), budgets);
          expect(b).toEqual(a);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('ends with a balance equal to the sum of what the gate released, whatever evaluation did', async () => {
    await fc.assert(
      fc.property(sequence, anyFile, fc.uniqueArray(fc.nat(13), { maxLength: 14 }), (probes, file, fail) => {
        const steps = run(probes, file, new Set(fail), [12, 24]);
        const charged = steps.reduce((sum, s) => sum + (s.decision.kind === 'release' ? s.decision.costBits : 0), 0);
        const last = steps[steps.length - 1] as Step;
        expect(last.ticket.spentBits).toBe(charged);
        expect(last.relationship.spentBits).toBe(charged);
        // One entry per probe, in order, refusals included (I-3), and the balance only ever goes up.
        expect(last.ticket.entries.map((e) => e.ref)).toEqual(probes.map((p) => p.id));
        expect(last.ticket.entries.map((e) => e.kind)).toEqual(
          steps.map((s) => (s.decision.kind === 'release' ? 'probe' : 'refusal')),
        );
        const spent = steps.map((s) => s.ticket.spentBits);
        spent.forEach((x, i) => expect(x).toBeGreaterThanOrEqual(spent[i - 1] ?? 0));
      }),
      { numRuns: 300 },
    );
  });

  it('leaves the charge in place when evaluation fails after it (D-30)', () => {
    const probe = probeOf('from requests where req_body == "x" return exists() as bool');
    const [ok] = run([probe], [{ start_ms: 0, req_body: 'x' }], new Set(), [16, 64]);
    const [failed] = run([probe], [{ start_ms: 0, req_body: 'x' }], new Set([0]), [16, 64]);
    expect(ok?.decision).toEqual({ kind: 'release', costBits: 1 });
    expect(failed?.ticket.spentBits).toBe(1);
    expect(failed?.relationship.spentBits).toBe(1);
    expect(failed).toEqual(ok);
    expect(failed?.ticket.entries).toHaveLength(1);
  });

  it('uses the real evaluator failure: a shape that cannot hold the answer throws ShapeError and costs nothing back', () => {
    const probe = probeOf('from requests where req_body == "x" return exists() as bool');
    const typed = typeProbe(probe, parseProbe(probe.text), HAR_SCHEMA);
    expect(() => evaluate({ ...typed, shape: wrongShape(typed.shape) }, [], HAR_SCHEMA)).toThrow(ShapeError);
  });
});

describe('the ledger module has no way to give bits back (P-6)', () => {
  const GIVES_BACK = /refund|credit|rebate|rollback|roll_?back|revert|undo|revers|reimburs|restor|decrement|reset|waive|forgive/i;

  it('exports no function that sounds like a refund', () => {
    const names = Object.keys(ledgerModule);
    expect(names).toEqual(expect.arrayContaining(['charge', 'recordRefusal', 'setBudget', 'exceeds']));
    expect(names.filter((n) => GIVES_BACK.test(n))).toEqual([]);
  });

  it('never lowers spentBits or rewrites an entry, whatever it is asked to do', async () => {
    const op = fc.oneof(
      fc.record({ kind: fc.constant('charge' as const), cost: fc.integer({ min: 0, max: 9 }) }),
      fc.record({ kind: fc.constant('refusal' as const), cost: fc.constant(0) }),
      fc.record({ kind: fc.constant('budget' as const), cost: fc.integer({ min: 0, max: 40 }) }),
    );
    await fc.assert(
      fc.property(fc.array(op, { maxLength: 25 }), (ops) => {
        let acc = fresh(16, 24);
        ops.forEach((o, i) => {
          const before = acc;
          try {
            if (o.kind === 'charge') acc = charge(acc, o.cost, `r-${i}`, AT).accounts;
            else if (o.kind === 'refusal') acc = recordRefusal(acc, `r-${i}`, AT).accounts;
            else acc = { ...acc, ticket: setBudget(acc.ticket, o.cost, `r-${i}`, AT).account };
          } catch {
            acc = before; // a refused charge changes nothing
          }
          for (const key of ['ticket', 'relationship'] as const) {
            expect(acc[key].spentBits).toBeGreaterThanOrEqual(before[key].spentBits);
            expect(acc[key].entries.slice(0, before[key].entries.length)).toEqual(before[key].entries);
            let total = 0;
            for (const e of acc[key].entries) {
              total += e.costBits;
              expect(e.spentAfter).toBe(total);
            }
          }
        });
      }),
      { numRuns: 300 },
    );
  });
});
