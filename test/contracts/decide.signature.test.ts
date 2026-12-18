// P-4 (constraints §3, technical-doc §5.3): `decide` cannot receive data. Its decision depends on the probe text, the
// schema in force and the balances, because nothing else is passed in. Three independent guards:
//   1. the type: exactly four parameters, none of which is or contains a record, binary data, `any` or `unknown`;
//   2. the arity and the declared parameter list in the source;
//   3. the import graph: `decide` cannot reach the evaluator, so it cannot compute over rows even by accident.
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { decide } from '../../packages/core/src/gate/decide';
import type { Accounts } from '../../packages/core/src/ledger/ledger';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';
import type { GateDecision, Probe } from '../../packages/core/src/types/probe';
import { coreFile, staticSpecifiers, transitiveImports, type Violates } from './support';

const DECIDE = 'gate/decide.ts';

type DecideParams = [
  probe: Probe,
  schema: Schema,
  accounts: Accounts,
  verifySig: (probe: Probe) => boolean,
];

describe('decide takes no data (P-4): the type', () => {
  it('is exactly (probe, schema, accounts, verifySig) and returns a GateDecision', () => {
    expect(decide.length).toBe(4);
    expectTypeOf(decide).parameters.toEqualTypeOf<DecideParams>();
    expectTypeOf(decide).returns.toEqualTypeOf<GateDecision>();
  });

  it('has no parameter that is or contains a record, binary data, any or unknown', () => {
    expectTypeOf<Violates<Parameters<typeof decide>>>().toEqualTypeOf<false>();
  });

  it('refuses a fifth argument, so a rows parameter cannot be added without breaking this file', () => {
    const neverCalled = (p: Probe, s: Schema, a: Accounts, rows: RecordRow[]) => {
      // @ts-expect-error decide has no data parameter
      return decide(p, s, a, () => true, rows);
    };
    expect(neverCalled).toBeTypeOf('function');
  });

  it('the checker itself detects the ways data could be passed (negative controls)', () => {
    expectTypeOf<Violates<[Probe, Schema, Accounts, RecordRow[]]>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<[Probe, RecordRow]>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ rows: readonly RecordRow[] }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<[Probe, (row: RecordRow) => boolean]>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ bytes: Uint8Array }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ nested: { deeper: [{ x: number }, unknown] } }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ cell: number | string | null }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<[Probe, any]>>().toEqualTypeOf<true>(); // eslint-disable-line @typescript-eslint/no-explicit-any
    expectTypeOf<Violates<DecideParams>>().toEqualTypeOf<false>();
  });
});

describe('decide takes no data (P-4): the source', () => {
  it('declares exactly the documented parameter list', () => {
    const fn = coreFile(DECIDE).statements.find(
      (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === 'decide',
    );
    expect(fn).toBeDefined();
    const declared = (fn?.parameters ?? []).map((p) => `${p.name.getText()}: ${p.type?.getText() ?? '<none>'}`);
    expect(declared).toEqual([
      'probe: Probe',
      'schema: Schema',
      'accounts: Accounts',
      'verifySig: (probe: Probe) => boolean',
    ]);
  });

  it('never names RecordRow or the evaluator in code', () => {
    const named: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && ['RecordRow', 'evaluate', 'checkShape', 'matchAll'].includes(n.text)) {
        named.push(n.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(coreFile(DECIDE));
    expect(named).toEqual([]);
  });

  it('imports nothing from the evaluator or from any parsers package', () => {
    const bad = staticSpecifiers(DECIDE).filter((s) => /evaluator|\/match$|parsers|^@veil\//.test(s));
    expect(bad).toEqual([]);
  });

  it('cannot reach the evaluator, row matching or the browser entry through any import chain', () => {
    const reach = transitiveImports(DECIDE);
    expect(reach.has('probe/parser.ts')).toBe(true); // sanity: the walk follows imports at all
    expect(reach.has('probe/typer.ts')).toBe(true);
    for (const forbidden of ['probe/evaluator.ts', 'probe/match.ts', 'browser.ts', 'index.ts']) {
      expect(reach.has(forbidden), `${forbidden} is reachable from ${DECIDE}`).toBe(false);
    }
  });
});
