// P-2 (SEC-03): windows and first/last read `start_ms` (the evaluator sorts by it and windows measure it), so a probe
// that uses either carries the label of `start_ms`. With the owner raising `start_ms` to Secret, two files that differ
// only in their start times (and so in their order) must answer every probe the typer calls Public identically.
// New file: the protected `noninterference.test.ts` is not edited.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ProbeError } from '../../packages/core/src/errors';
import { withOverrides } from '../../packages/core/src/gate/schema';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import type { RecordRow } from '../../packages/core/src/types/labels';
import type { TypedProbe } from '../../packages/core/src/types/probe';
import { HAR_SCHEMA, probeOf, probeText, twinFiles } from './har-gen';

const SECRET_START = withOverrides(HAR_SCHEMA, { start_ms: 'secret' });
const PAIRS = 300;
const PROBES = 200;

function typedUnder(text: string): TypedProbe | undefined {
  try {
    return typeProbe(probeOf(text), parseProbe(text), SECRET_START);
  } catch (e) {
    if (e instanceof ProbeError) return undefined;
    throw e;
  }
}

/** Twin files whose start times (and so their order) also differ: Secret under `SECRET_START`. */
const startTwins = fc
  .tuple(twinFiles, fc.array(fc.integer({ min: 0, max: 6000 }), { minLength: 10, maxLength: 10 }))
  .map(([{ a, b }, starts]) => ({ a, b: b.map((row, i): RecordRow => ({ ...row, start_ms: starts[i] ?? 0 })) }));

const label = (text: string) => typedUnder(text)?.resultLabel;

describe('SEC-03: windows and first/last carry the label of start_ms', () => {
  it('is Public under the default schema and Secret once start_ms is raised', () => {
    const win = 'from requests where status == 401 and after(kind == "token_refresh", within 2000 ms) return count() in buckets [0, 1, 5]';
    const pick = 'from requests return same(first.status, last.status) as bool';
    const dictPick = 'from requests return first.method as dict(methods)';
    for (const text of [win, pick, dictPick]) {
      expect(typeProbe(probeOf(text), parseProbe(text), HAR_SCHEMA).resultLabel, text).toBe('public');
      expect(label(text), text).toBe('secret');
    }
    // Order-free outputs over a filter without a window do not read start_ms.
    expect(label('from requests where status == 401 return count() in buckets [0, 1, 5]')).toBe('public');
  });

  it('answers a Public probe identically on files that differ in Secret start times', async () => {
    const probes = await fc.sample(
      probeText.map(typedUnder).filter((t): t is TypedProbe => t !== undefined && t.resultLabel === 'public'),
      { numRuns: PROBES },
    );
    expect(probes.length).toBe(PROBES);
    await fc.assert(
      fc.property(startTwins, ({ a, b }) => {
        for (const t of probes) {
          expect(evaluate(t, b, SECRET_START), t.probe.text).toEqual(evaluate(t, a, SECRET_START));
        }
      }),
      { numRuns: PAIRS },
    );
  }, 120_000);

  it('is not vacuous: under the default labels some window or pick does see the new start times', async () => {
    const window = typeProbe(
      probeOf('from requests where after(status == 500, within 100 ms) return exists() as bool'),
      parseProbe('from requests where after(status == 500, within 100 ms) return exists() as bool'),
      HAR_SCHEMA,
    );
    const a: RecordRow[] = [{ status: 500, start_ms: 0 }, { status: 200, start_ms: 50 }];
    const b: RecordRow[] = [{ status: 500, start_ms: 0 }, { status: 200, start_ms: 5000 }];
    expect(evaluate(window, a, HAR_SCHEMA)).not.toEqual(evaluate(window, b, HAR_SCHEMA));
  });
});
