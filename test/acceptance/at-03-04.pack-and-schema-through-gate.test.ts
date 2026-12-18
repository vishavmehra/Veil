// AT-03 and AT-04 on the REAL schema (`har/1`) and the REAL pack, through the data owner's real inbound gate. The unit
// tests (`test/core/parser.test.ts` "AT-03: generated probes", `test/core/typer.test.ts` AT-04) use a test schema; this
// adds: every probe in `packs/demo.pack.json` is released by an owner's gate at the cost the pack states, 200 generated
// invalid strings are refused with a rule by the same derivation the gate runs, and a bucketed count over each real
// Secret field is Secret and costs ceil(log2(buckets)) bits, charged exactly that on the ledger.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import { deriveAuto } from '../../static/shared/derive';
import { ask, call, makeSite, pair } from '../backend/harness';
import { invalidText } from '../core/probe-gen';

const RULES = [
  'parse-error',
  'unknown-field',
  'no-output-shape',
  'too-many-outputs',
  'sealed-dependency',
  'no-declassifier',
  'budget-exceeded',
  'bad-signature',
  'rate-limit',
  'type-error',
  'wrong-partner',
];

/** Secret fields of har/1 (`packages/core/src/schemas/har.schema.ts`), as the language writes them in a condition. */
const SECRET_FIELDS = ['header("authorization")', 'header("cookie")', 'header("set-cookie")', 'req_body', 'res_body'];
const edges = (n: number): string => `[${Array.from({ length: n }, (_, i) => i * 10).join(', ')}]`;

describe('AT-03 on the real pack and schema', () => {
  it('every probe in the pack is released by the owner\'s gate at the cost the pack states, and charged that', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA } = await pair(owner, vendor);
    for (const [i, p] of packJson.probes.entries()) {
      const scope = `ticket:PACK-${i + 1}`; // one account each: the budget is not what this checks
      await ask(vendor, orgA, p.text, scope);
      const item = (await call(owner, 'probe.inbox', { scope })).find((x) => x.probe.text === p.text);
      expect(item?.decision, p.id).toMatchObject({ kind: 'release', costBits: p.costBits });
    }
  });

  it('200 generated invalid strings are all refused with a rule by the derivation the gate runs', async () => {
    await fc.assert(
      fc.property(invalidText, (text) => {
        const d = deriveAuto(text);
        expect(d.ok).toBe(false);
        if (!d.ok) expect(RULES).toContain(d.rule);
      }),
      { numRuns: 200 },
    );
  });
});

describe('AT-04 on the real schema', () => {
  it.each(SECRET_FIELDS)('a bucketed count filtered on %s is Secret and costs ceil(log2(buckets))', (field) => {
    for (let n = 2; n <= 8; n++) {
      const d = deriveAuto(`from requests where ${field} == "x" return count() in buckets ${edges(n)}`);
      expect(d.ok, `${field} ${n}`).toBe(true);
      if (!d.ok) continue;
      expect(d.typed.resultLabel).toBe('secret');
      expect(d.decision).toMatchObject({ kind: 'release', costBits: Math.ceil(Math.log2(n)) });
    }
  });

  it('the owner\'s ledger is charged exactly that, once the question is answered', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA, orgB } = await pair(owner, vendor);
    for (const n of [2, 3, 5, 8]) {
      const scope = `ticket:BITS-${n}`;
      const text = `from requests where req_body == "x" return count() in buckets ${edges(n)}`;
      await ask(vendor, orgA, text, scope);
      const item = (await call(owner, 'probe.inbox', { scope }))[0];
      expect(item?.decision).toMatchObject({ kind: 'release', costBits: Math.ceil(Math.log2(n)) });
      // The charge is made at the decision, before any answer exists (invariant I-2).
      expect((await call(owner, 'ledger.get', { partner: orgB, scope })).spentBits).toBe(Math.ceil(Math.log2(n)));
    }
  });
});
