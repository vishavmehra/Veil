// P-3 (constraints §3, technical-doc §5.2, testing.md §3.3): what may leave. The decision table is written out here
// from the documentation, not read back from the code:
//
//   public result                                  -> release, 0 bits
//   secret  exists() as bool                       -> release, 1 bit
//   secret  same(...) as bool                      -> release, 1 bit
//   secret  count() in buckets [k edges]           -> release, ceil(log2 k) bits
//   secret  min / max / p50 / p95, or a dict       -> refuse no-declassifier
//   sealed  anything                               -> refuse sealed-dependency
//   group by g listed values                       -> the cost is multiplied by g + 1
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decide, releaseRule } from '../../packages/core/src/gate/decide';
import type { Accounts } from '../../packages/core/src/ledger/ledger';
import type { Label, Schema } from '../../packages/core/src/types/labels';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';
import type { GateDecision, RefusalRule, TypedProbe } from '../../packages/core/src/types/probe';
import { HAR_SCHEMA, SENDER, probeOf, typedProbe } from './har-gen';

// The HAR schema plus one Secret and one Sealed number, so that min/max/percentiles over a non-Public field exist.
const SCHEMA: Schema = {
  ...HAR_SCHEMA,
  fields: [
    ...HAR_SCHEMA.fields,
    { name: 'secret_amount', type: { kind: 'int', min: 0, max: 9 }, label: 'secret' },
    { name: 'sealed_amount', type: { kind: 'int', min: 0, max: 9 }, label: 'sealed' },
  ],
};

const account = (scope: string, budgetBits: number): LedgerAccount => ({
  partner: SENDER,
  scope,
  budgetBits,
  spentBits: 0,
  entries: [],
});
const accounts = (ticket = 64, relationship = 64): Accounts => ({
  ticket: account('ticket:T-1', ticket),
  relationship: account('relationship', relationship),
});
const verify = () => true;
const decideText = (text: string, acc: Accounts = accounts()): GateDecision =>
  decide(probeOf(text), SCHEMA, acc, verify);

// ---- the matrix ----------------------------------------------------------------------------------------

const RANK: Record<Label, number> = { public: 0, secret: 1, sealed: 2 };
const join = (...ls: Label[]): Label => ls.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'public');
/** ceil(log2 n) for n >= 1, by counting bits of n - 1. */
const ceilLog2 = (n: number): number => (n <= 1 ? 0 : (n - 1).toString(2).length);

const FILTERS: { label: Label; where: string }[] = [
  { label: 'public', where: '' },
  { label: 'public', where: 'where status == 401' },
  { label: 'public', where: 'where kind == "login" and after(status >= 500, within 1000 ms)' },
  { label: 'secret', where: 'where header("authorization") == "tok-a"' },
  { label: 'secret', where: 'where req_body == res_body' },
  { label: 'secret', where: 'where status == 401 and not before(header("cookie") != "x", within 500 ms)' },
  { label: 'sealed', where: 'where query("email") == "a@b.c"' },
  { label: 'sealed', where: 'where header("x-id") == "7" or status == 200' },
  { label: 'sealed', where: 'where req_body == "x" and query("id") == "y"' },
];

type OutputKind = 'exists' | 'same' | 'count' | 'stat' | 'dict';
const EDGES = [0, 1, 5, 20, 50, 100, 200, 500];
const OUTPUTS: { kind: OutputKind; field: Label; text: string; k?: number }[] = [
  { kind: 'exists', field: 'public', text: 'exists() as bool' },
  ...[1, 2, 3, 4, 5, 8].map((k) => ({
    kind: 'count' as const,
    field: 'public' as const,
    k,
    text: `count() in buckets [${EDGES.slice(0, k).join(', ')}]`,
  })),
  ...(['min', 'max', 'p50', 'p95'] as const).flatMap((fn) =>
    (
      [
        ['public', 'duration_ms'],
        ['secret', 'secret_amount'],
        ['sealed', 'sealed_amount'],
      ] as const
    ).map(([field, name]) => ({ kind: 'stat' as const, field, text: `${fn}(${name}) in buckets [0, 10, 100]` })),
  ),
  { kind: 'same', field: 'public', text: 'same(first.status, last.status) as bool' },
  { kind: 'same', field: 'secret', text: 'same(first.header("cookie"), last.header("cookie")) as bool' },
  { kind: 'same', field: 'sealed', text: 'same(first.query("email"), last.query("email")) as bool' },
  { kind: 'same', field: 'sealed', text: 'same(first.header("cookie"), last.query("id")) as bool' },
  { kind: 'dict', field: 'public', text: 'first.kind as dict(kinds)' },
  { kind: 'dict', field: 'public', text: 'last.endpoint as dict(endpoints)' },
  { kind: 'dict', field: 'secret', text: 'first.header("cookie") as dict(kinds)' },
  { kind: 'dict', field: 'sealed', text: 'last.query("id") as dict(kinds)' },
];

const ENDPOINTS = ['auth.login', 'auth.refresh', 'auth.logout', 'users.me', 'users.orders', 'orders.create', 'assets.static'];
const GROUPS: { groups: number; clause: string }[] = [
  { groups: 1, clause: '' },
  { groups: 2, clause: 'group by kind in ["login"]' },
  { groups: 4, clause: `group by endpoint in [${ENDPOINTS.slice(0, 3).map((e) => JSON.stringify(e)).join(', ')}]` },
  { groups: 8, clause: `group by endpoint in [${ENDPOINTS.map((e) => JSON.stringify(e)).join(', ')}]` },
];

type Expected = { kind: 'release'; costBits: number } | { kind: 'refuse'; rule: RefusalRule };

/** The §5.2 table. `groups` counts the implicit "other" group (1 when there is no `group by`). */
function expectedDecision(label: Label, o: { kind: OutputKind; k?: number }, groups: number): Expected {
  if (label === 'sealed') return { kind: 'refuse', rule: 'sealed-dependency' };
  if (label === 'public') return { kind: 'release', costBits: 0 };
  switch (o.kind) {
    case 'exists':
    case 'same':
      return { kind: 'release', costBits: groups * 1 };
    case 'count':
      return { kind: 'release', costBits: groups * ceilLog2(o.k ?? 0) };
    case 'stat':
    case 'dict':
      return { kind: 'refuse', rule: 'no-declassifier' };
  }
}

const text = (where: string, group: string, out: string) =>
  ['from requests', where, group, `return ${out}`].filter(Boolean).join(' ');

describe('release rule: every label against every output kind (P-3)', () => {
  const cases = FILTERS.flatMap((f) =>
    OUTPUTS.flatMap((o) =>
      GROUPS.map((g) => ({
        probe: text(f.where, g.clause, o.text),
        label: join(f.label, o.field),
        o,
        groups: g.groups,
      })),
    ),
  );

  it('covers every cell of the table', () => {
    const cells = new Set(cases.map((c) => `${c.label}/${c.o.kind}`));
    for (const label of ['public', 'secret', 'sealed'] as const)
      for (const kind of ['exists', 'same', 'count', 'stat', 'dict'] as const) expect(cells).toContain(`${label}/${kind}`);
    expect(cases.length).toBeGreaterThan(400);
  });

  it('releases and refuses exactly as the table says, with the table cost', () => {
    for (const c of cases) {
      const want = expectedDecision(c.label, c.o, c.groups);
      const got = decideText(c.probe);
      if (want.kind === 'release') {
        expect(got, c.probe).toEqual({ kind: 'release', costBits: want.costBits });
      } else {
        expect(got.kind, c.probe).toBe('refuse');
        expect(got.kind === 'refuse' && got.rule, c.probe).toBe(want.rule);
      }
    }
  });

  it('refuses Sealed first: with no budget at all, and with any output shape', () => {
    const none = accounts(0, 0);
    for (const c of cases.filter((x) => x.label === 'sealed')) {
      const got = decideText(c.probe, none);
      expect(got.kind === 'refuse' && got.rule, c.probe).toBe('sealed-dependency');
    }
  });

  it('refuses a Secret min, max, p50, p95 or dict with no-declassifier, however large the budget', () => {
    const rich = accounts(64, 64);
    for (const c of cases.filter((x) => x.label === 'secret' && (x.o.kind === 'stat' || x.o.kind === 'dict'))) {
      const got = decideText(c.probe, rich);
      expect(got.kind === 'refuse' && got.rule, c.probe).toBe('no-declassifier');
    }
  });

  it('checks the release rule before the budget, and the budget only for what the rule releases', () => {
    const none = accounts(0, 0);
    const budgetRule = (t: string) => {
      const d = decideText(t, none);
      return d.kind === 'refuse' ? d.rule : 'release';
    };
    expect(budgetRule('from requests where req_body == "x" return exists() as bool')).toBe('budget-exceeded');
    expect(budgetRule('from requests where req_body == "x" return count() in buckets [0]')).toBe('release'); // 0 bits
    expect(budgetRule('from requests where status == 401 return exists() as bool')).toBe('release'); // Public is free
    expect(budgetRule('from requests where req_body == "x" return p95(duration_ms) in buckets [0, 5]')).toBe('no-declassifier');
    expect(budgetRule('from requests where query("id") == "x" return exists() as bool')).toBe('sealed-dependency');
  });
});

describe('release rule: the rule function on its own', () => {
  const declassifiers = ['none', 'exists', 'same', 'bucketed-count'] as const;
  const typed = (resultLabel: Label, declassifier: TypedProbe['declassifier'], costBits: number): TypedProbe => ({
    probe: probeOf('x'),
    ast: { source: 'requests', output: { kind: 'agg-bool', agg: { kind: 'exists' } } },
    resultLabel,
    shape: { kind: 'bool' },
    declassifier,
    costBits,
  });

  it('releases a Public result for free whatever its declassifier or recorded cost', () => {
    for (const d of declassifiers) expect(releaseRule(typed('public', d, 5))).toEqual({ kind: 'release', costBits: 0 });
  });

  it('releases a Secret result only through exists, same or a bucketed count, at the typed cost', () => {
    for (const d of ['exists', 'same', 'bucketed-count'] as const)
      expect(releaseRule(typed('secret', d, 3))).toEqual({ kind: 'release', costBits: 3 });
    const none = releaseRule(typed('secret', 'none', 3));
    expect(none.kind === 'refuse' && none.rule).toBe('no-declassifier');
  });

  it('refuses a Sealed result whatever its declassifier', () => {
    for (const d of declassifiers) {
      const got = releaseRule(typed('sealed', d, 1));
      expect(got.kind === 'refuse' && got.rule).toBe('sealed-dependency');
    }
  });
});

describe('release rule on generated probes', () => {
  it('follows the table for any well-typed probe', async () => {
    await fc.assert(
      fc.property(typedProbe, (t) => {
        const got = decide(probeOf(t.probe.text), HAR_SCHEMA, accounts(), verify);
        if (t.resultLabel === 'sealed') {
          expect(got.kind === 'refuse' && got.rule, t.probe.text).toBe('sealed-dependency');
        } else if (t.resultLabel === 'public') {
          expect(got, t.probe.text).toEqual({ kind: 'release', costBits: 0 });
        } else if (['exists', 'same', 'bucketed-count'].includes(t.declassifier)) {
          expect(got, t.probe.text).toEqual({ kind: 'release', costBits: t.costBits });
          expect(t.costBits).toBeGreaterThanOrEqual(0);
        } else {
          expect(got.kind === 'refuse' && got.rule, t.probe.text).toBe('no-declassifier');
        }
      }),
      { numRuns: 500 },
    );
  });

  it('gives a Secret-derived min, max, percentile or dictionary pick no declassifier', async () => {
    await fc.assert(
      fc.property(typedProbe, (t) => {
        const o = t.ast.output;
        const direct = o.kind === 'pick-dict' || (o.kind === 'agg-buckets' && o.agg.kind === 'stat');
        if (direct) expect(t.declassifier, t.probe.text).toBe('none');
        if (o.kind === 'agg-bool') expect(t.declassifier).toBe('exists');
        if (o.kind === 'same') expect(t.declassifier).toBe('same');
        if (o.kind === 'agg-buckets' && o.agg.kind === 'count') expect(t.declassifier).toBe('bucketed-count');
      }),
      { numRuns: 500 },
    );
  });
});
