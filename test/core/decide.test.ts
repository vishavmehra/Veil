import { describe, expect, it, vi } from 'vitest';
import { decide, releaseRule } from '../../packages/core/src/gate/decide';
import { withOverrides } from '../../packages/core/src/gate/schema';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import type { Label } from '../../packages/core/src/types/labels';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';
import type { GateDecision, OutputShape, RefusalRule, TypedProbe } from '../../packages/core/src/types/probe';
import { HAR, SENDER, WORKED, probeOf } from './har-like.schema';

const account = (scope: string, budgetBits: number, spentBits = 0): LedgerAccount => ({
  partner: SENDER,
  scope,
  budgetBits,
  spentBits,
  entries: [],
});
const roomy = () => ({ ticket: account('ticket:ACME-1', 16), relationship: account('relationship', 64) });
const ok = () => true;

const run = (text: string, accounts = roomy(), schema = HAR) =>
  decide(probeOf(text, schema.id), schema, accounts, ok);
const ruleOf = (d: GateDecision): RefusalRule | 'release' => (d.kind === 'release' ? 'release' : d.rule);

const SECRET_EXISTS = WORKED[3]!.text; // 1 bit
const PUBLIC_COUNT = WORKED[0]!.text; // 0 bits

describe('decide: every refusal rule is reachable', () => {
  it.each<[string, RefusalRule]>([
    ['from requests return exists() as bool extra', 'parse-error'],
    ['from requests return header("authorization")', 'no-output-shape'],
    ['from requests where nope == 1 return exists() as bool', 'unknown-field'],
    ['from requests where req_body < "a" return exists() as bool', 'type-error'],
    [
      'from requests group by kind in ["a","b","c","d","e","f","g","h"] return exists() as bool',
      'too-many-outputs',
    ],
    [WORKED[7]!.text, 'sealed-dependency'],
    [WORKED[6]!.text, 'no-declassifier'],
    ['from requests where req_body == "x" return first.kind as dict(kinds)', 'no-declassifier'],
  ])('%s -> %s', (text, rule) => expect(ruleOf(run(text))).toBe(rule));

  it('bad-signature comes first, even for text that would not parse', () => {
    const verify = vi.fn(() => false);
    const probe = probeOf('not a probe');
    expect(decide(probe, HAR, roomy(), verify)).toEqual({
      kind: 'refuse',
      rule: 'bad-signature',
      detail: expect.any(String),
    });
    expect(verify).toHaveBeenCalledWith(probe);
  });

  it('budget-exceeded is reachable', () => {
    expect(
      ruleOf(
        run(SECRET_EXISTS, { ticket: account('ticket:A', 0), relationship: account('relationship', 64) }),
      ),
    ).toBe('budget-exceeded');
  });
});

describe('decide: releases', () => {
  it.each(WORKED.filter((w) => w.cost !== undefined).map((w) => [w.n, w.cost!]))(
    'worked example %i releases at %i bits',
    (n, cost) => expect(run(WORKED[n - 1]!.text)).toEqual({ kind: 'release', costBits: cost }),
  );
});

describe('decide: budget on both accounts (D-32)', () => {
  const both = (t: [number, number], r: [number, number]) => ({
    ticket: account('ticket:A', t[0], t[1]),
    relationship: account('relationship', r[0], r[1]),
  });

  it('a charge that lands exactly on the budget releases; one bit over refuses (ticket)', () => {
    expect(run(SECRET_EXISTS, both([16, 15], [64, 0]))).toEqual({ kind: 'release', costBits: 1 });
    expect(ruleOf(run(SECRET_EXISTS, both([16, 16], [64, 0])))).toBe('budget-exceeded');
  });

  it('the same boundary holds on the relationship account', () => {
    expect(run(SECRET_EXISTS, both([16, 0], [64, 63]))).toEqual({ kind: 'release', costBits: 1 });
    expect(ruleOf(run(SECRET_EXISTS, both([16, 0], [64, 64])))).toBe('budget-exceeded');
  });

  it('a multi-bit cost is checked whole', () => {
    const ten = WORKED[9]!.text; // 3 bits
    expect(run(ten, both([3, 0], [3, 0]))).toEqual({ kind: 'release', costBits: 3 });
    expect(ruleOf(run(ten, both([3, 1], [64, 0])))).toBe('budget-exceeded');
    expect(ruleOf(run(ten, both([64, 0], [3, 1])))).toBe('budget-exceeded');
  });

  it('a Public probe releases with an exhausted budget', () => {
    expect(run(PUBLIC_COUNT, both([16, 16], [64, 64]))).toEqual({ kind: 'release', costBits: 0 });
  });

  it('refuses to check budgets against another partner', () => {
    const accounts = { ...roomy(), ticket: { ...account('ticket:A', 16), partner: 'someone-else' } };
    expect(() => run(SECRET_EXISTS, accounts)).toThrow(/partner/);
  });
});

describe('decide: owner label overrides (D-28)', () => {
  it('raising a field to Sealed refuses probes over it', () => {
    const s = withOverrides(HAR, { 'header.cookie': 'sealed' });
    expect(ruleOf(run(WORKED[4]!.text, roomy(), s))).toBe('sealed-dependency');
    expect(ruleOf(run(WORKED[3]!.text, roomy(), s))).toBe('release'); // header.authorization still Secret
  });

  it('can relabel a wildcard entry as a whole', () => {
    expect(ruleOf(run(WORKED[3]!.text, roomy(), withOverrides(HAR, { 'header.*': 'sealed' })))).toBe(
      'sealed-dependency',
    );
  });

  it('cannot create a field and does not change the base schema', () => {
    const s = withOverrides(HAR, { nope: 'public' });
    expect(ruleOf(run('from requests where nope == 1 return exists() as bool', roomy(), s))).toBe(
      'unknown-field',
    );
    expect(s.fields).toEqual(HAR.fields);
    withOverrides(HAR, { status: 'sealed' });
    expect(HAR.fields.find((f) => f.name === 'status')?.label).toBe('public');
  });
});

describe('decide: determinism and data independence (P-4)', () => {
  it('refusal details depend only on probe text and schema, not on balances', () => {
    const text = WORKED[6]!.text;
    const a = run(text, roomy());
    const b = run(text, { ticket: account('ticket:B', 0, 0), relationship: account('relationship', 1, 1) });
    expect(a).toEqual(b);
  });

  it('takes exactly four parameters: probe, schema, accounts, verifySig', () => {
    expect(decide.length).toBe(4);
  });
});

describe('releaseRule (P-3)', () => {
  const tp = (resultLabel: Label, declassifier: TypedProbe['declassifier'], costBits = 2): TypedProbe => {
    const text = 'from requests return exists() as bool';
    const shape: OutputShape = { kind: 'bool' };
    return { ...typeProbe(probeOf(text), parseProbe(text), HAR), resultLabel, declassifier, shape, costBits };
  };

  it.each<[Label, TypedProbe['declassifier'], RefusalRule | 'release']>([
    ['public', 'none', 'release'],
    ['public', 'exists', 'release'],
    ['secret', 'exists', 'release'],
    ['secret', 'same', 'release'],
    ['secret', 'bucketed-count', 'release'],
    ['secret', 'none', 'no-declassifier'],
    ['sealed', 'none', 'sealed-dependency'],
    ['sealed', 'exists', 'sealed-dependency'],
    ['sealed', 'same', 'sealed-dependency'],
    ['sealed', 'bucketed-count', 'sealed-dependency'],
  ])('%s via %s -> %s', (label, d, out) => expect(ruleOf(releaseRule(tp(label, d)))).toBe(out));

  it('Public releases cost 0; Secret releases cost the typed cost', () => {
    expect(releaseRule(tp('public', 'exists', 2))).toEqual({ kind: 'release', costBits: 0 });
    expect(releaseRule(tp('secret', 'exists', 2))).toEqual({ kind: 'release', costBits: 2 });
  });
});
