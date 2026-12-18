import { describe, expect, it } from 'vitest';
import demoJson from '../../packs/demo.pack.json';
import type { Pack, PackErrorCode } from '../../packages/core/src/agent/packs';
import { validatePack } from '../../packages/core/src/agent/packs';

function loadDemo(): Pack {
  const result = validatePack(demoJson);
  if (!result.ok) throw new Error(`demo pack invalid: ${JSON.stringify(result.errors)}`);
  return result.pack;
}

/** Deep copy of the raw demo JSON, for tests that break one thing. */
const clone = (): Pack => JSON.parse(JSON.stringify(demoJson)) as Pack;

function firstCause(pack: Pack): Pack['causes'][number] {
  const c = pack.causes[0];
  if (c === undefined) throw new Error('pack has no causes');
  return c;
}

function codes(raw: unknown): PackErrorCode[] {
  const result = validatePack(raw);
  return result.ok ? [] : result.errors.map((e) => e.code);
}

describe('demo pack (content.md §3.3)', () => {
  it('validates', () => {
    const pack = loadDemo();
    expect(pack.id).toBe('pk.demoapp.auth/1');
    expect(pack.causes.map((c) => c.id)).toEqual([
      'cz.refresh-fails',
      'cz.old-cookie',
      'cz.clock-skew',
      'cz.no-credentials',
      'cz.server-errors',
    ]);
  });

  it('keeps Secret-touching cost under the default budget and Public probes free', () => {
    const pack = loadDemo();
    const secret = pack.probes.filter((p) => p.label === 'secret');
    expect(secret.map((p) => [p.id, p.costBits])).toEqual([['pb.cookie-unchanged', 1]]);
    expect(pack.probes.filter((p) => p.label === 'public').every((p) => p.costBits === 0)).toBe(true);
  });

  it('every probe has an answer set for every cause', () => {
    const pack = loadDemo();
    for (const c of pack.causes) expect(Object.keys(c.expect).sort()).toEqual(pack.probes.map((p) => p.id).sort());
  });

  it('every cause has explain and fix text', () => {
    for (const c of loadDemo().causes) {
      expect(c.explain).toBeTruthy();
      expect(c.fix).toBeTruthy();
    }
  });
});

describe('validatePack rejects', () => {
  it('data that is not a pack', () => {
    expect(codes(null)).toEqual(['malformed']);
    expect(codes({ id: 'x' })).toEqual(['malformed']);
    expect(codes({ ...clone(), causes: [] })).toEqual(['malformed']);
  });

  it('a missing answer set', () => {
    const pack = clone();
    delete firstCause(pack).expect['pb.count-401'];
    expect(codes(pack)).toContain('missing-expect');
  });

  it('an answer set for an unknown probe', () => {
    const pack = clone();
    firstCause(pack).expect['pb.nope'] = [true];
    expect(codes(pack)).toContain('unknown-probe');
  });

  it('an empty or non-answer set', () => {
    const empty = clone();
    firstCause(empty).expect['pb.count-401'] = [];
    expect(codes(empty)).toContain('bad-answer');
    const wrong = clone();
    firstCause(wrong).expect['pb.count-401'] = ['one' as unknown as number];
    expect(codes(wrong)).toContain('bad-answer');
  });

  it('a Public probe with a cost, and a negative cost', () => {
    const pub = clone();
    const first = pub.probes[0];
    if (first) first.costBits = 1;
    expect(codes(pub)).toContain('bad-cost');
    const neg = clone();
    const sec = neg.probes.find((p) => p.label === 'secret');
    if (sec) sec.costBits = -1;
    expect(codes(neg)).toContain('bad-cost');
  });

  it('duplicate ids', () => {
    const pack = clone();
    pack.causes.push(structuredClone(pack.causes[0]) as Pack['causes'][number]);
    expect(codes(pack)).toContain('duplicate-id');
  });

  it('two causes no probe can tell apart', () => {
    const pack = clone();
    const [a, b] = pack.causes;
    if (a && b) pack.causes[1] = { ...structuredClone(a), id: b.id, title: b.title };
    expect(codes(pack)).toContain('pair-unseparated');
  });

  it('Secret probes that cost the whole ticket budget', () => {
    const pack = clone();
    const sec = pack.probes.find((p) => p.label === 'secret');
    if (sec) sec.costBits = 16;
    expect(codes(pack)).toContain('secret-cost-over-budget');
  });
});
