// AT-05 on the REAL sample file and the REAL probe pack, parsed by the real parser: twins of the file that differ only in
// their Secret and Sealed values (changed to other values, or made all equal) give identical answers to every
// Public-typed question the pack holds. `test/contracts/noninterference.test.ts` does this over generated files and
// generated probes; this is the same property on the file the demo and the judges use. Non-vacuity: the Secret question
// of the pack DOES change between twins, so the twins really differ where it matters.
import { lookupField, validatePack } from '@veil/core';
import type { RecordRow } from '@veil/core';
import { describe, expect, it } from 'vitest';
import packJson from '../../packs/demo.pack.json';
import { deriveAuto } from '../../static/shared/derive';
import { evaluateRows, readRows, schemaFor } from '../../static/shared/engine.kernel';
import { SAMPLE_HAR } from './support';

const checked = validatePack(packJson);
if (!checked.ok) throw new Error('the demo pack is invalid');
const pack = checked.pack;
const schema = schemaFor('har/1');
if (schema === undefined) throw new Error('no har/1 schema');

type Change = (value: string | number, name: string, row: number) => string | number;

function twin(rows: readonly RecordRow[], change: Change): RecordRow[] {
  return rows.map((row, i) =>
    Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        const label = lookupField(schema as NonNullable<typeof schema>, name)?.label;
        return [name, value !== null && (label === 'secret' || label === 'sealed') ? change(value, name, i) : value];
      }),
    ),
  );
}

const other: Change = (v, name, i) => (typeof v === 'number' ? v + 1_000_003 + i : `${String(v).split('').reverse().join('')}~${name}~${i}`);
const allEqual: Change = (v) => (typeof v === 'number' ? 7 : 'same-everywhere');

function answers(rows: readonly RecordRow[], label: 'public' | 'secret'): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of pack.probes) {
    const d = deriveAuto(p.text);
    if (!d.ok || d.decision.kind !== 'release' || d.typed.resultLabel !== label) continue;
    out[p.id] = evaluateRows(d.typed, rows, d.schema);
  }
  return out;
}

describe('AT-05 on the sample file: Public answers do not move when only Secret and Sealed values do', () => {
  it('the pack has Public and Secret questions to compare, and the file has values to change', async () => {
    const { rows, summary } = await readRows(new Blob([SAMPLE_HAR]), schema);
    expect(summary.secretValues).toBeGreaterThan(50);
    expect(summary.sealedValues).toBeGreaterThan(20);
    expect(Object.keys(answers(rows, 'public')).length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(answers(rows, 'secret')).length).toBeGreaterThanOrEqual(1);
  });

  it('every Public-typed pack question gives the same answer on the file and on both twins', async () => {
    const { rows } = await readRows(new Blob([SAMPLE_HAR]), schema);
    const original = answers(rows, 'public');
    const changed = twin(rows, other);
    const equal = twin(rows, allEqual);
    expect(JSON.stringify(changed)).not.toBe(JSON.stringify(rows)); // the twins are different files
    expect(JSON.stringify(equal)).not.toBe(JSON.stringify(rows));
    expect(answers(changed, 'public')).toEqual(original);
    expect(answers(equal, 'public')).toEqual(original);
  });

  it('the Secret question does see the difference (so the comparison above can fail)', async () => {
    const { rows } = await readRows(new Blob([SAMPLE_HAR]), schema);
    const secret = answers(rows, 'secret');
    const onEqual = answers(twin(rows, allEqual), 'secret');
    expect(Object.keys(secret)).toContain('pb.cookie-unchanged');
    expect(onEqual).not.toEqual(secret); // false on the file, true when every Secret value is the same
  });
});
