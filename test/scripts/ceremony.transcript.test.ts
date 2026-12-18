// scripts/ceremony/transcript.mjs: the pure bookkeeping of a phase-2 ceremony (docs/plans/p2-production-proof.md §3.5).
// No snarkjs here: a transcript and what a verifier measured are plain data, so every rule gets a test that breaks only it.
// The real-snarkjs run is test/circuits/ceremony.dry-run.test.ts. The log sample below is real `zkey verify` output
// (snarkjs 0.8.0, captured 2026-12-18) of a key with one contribution and a beacon.
import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_POLICY,
  attestationText,
  checkTranscript,
  contributionCount,
  isClosed,
  newTranscript,
  normalizeBeaconHex,
  parseVerifyLog,
  tipOf,
  validContributorName,
  withFinal,
  withStep,
  type CheckOptions,
  type Observed,
  type Transcript,
} from '../../scripts/ceremony/transcript.mjs';

const hx = (n: number, len: number) => n.toString(16).padStart(len, '0');
const sha = (n: number) => hx(n, 64);
const h512 = (n: number) => hx(n, 128);
const at = (min: number) => `2027-02-04T10:${String(min).padStart(2, '0')}:00.000Z`;
const REHEARSAL = { minContributors: 3, minBeaconIterationsExp: 10 };

/** A valid, finalized transcript with `n` contributors and (unless `beacon` is false) a beacon at exponent `exp`. */
function make({ n = 3, beacon = true, exp = 20, final = true }: { n?: number; beacon?: boolean; exp?: number; final?: boolean } = {}): Transcript {
  let t = newTranscript({
    circuitName: 'schedule_bound',
    r1cs: { file: 'circuit.r1cs', sha256: sha(1) },
    ptau: { file: 'powersOfTau28_hez_final_17.ptau', sha256: sha(2), source: 'test' },
    policy: { minContributors: 3, minBeaconIterationsExp: 20, beaconRule: 'hash of the first block of a named chain after a named time' },
    initStep: { file: 'circuit_0000.zkey', sha256: sha(100), at: at(0) },
  });
  for (let i = 1; i <= n; i++) {
    t = withStep(t, { type: 'contribution', name: `Person ${i}`, file: `circuit_000${i}.zkey`, inputSha256: sha(99 + i), sha256: sha(100 + i), contributionHash: h512(i), at: at(i) });
  }
  if (beacon) {
    t = withStep(t, {
      type: 'beacon', name: 'Final beacon', file: `circuit_000${n + 1}.zkey`, inputSha256: sha(100 + n), sha256: sha(101 + n), contributionHash: h512(50),
      beaconHash: 'ab'.repeat(32), beaconSource: 'block 123456 of a public chain', numIterationsExp: exp, at: at(n + 1),
    });
  }
  return final ? withFinal(t, { zkeySha256: tipOf(t).sha256, circuitHash: h512(77), circuitId: sha(88) }) : t;
}

/** What a verifier would have measured on a faithful copy of `t`. */
function measured(t: Transcript): Observed {
  return {
    ptauSha256: t.ptau.sha256,
    r1csSha256: t.circuit.r1cs.sha256,
    zkeySha256: tipOf(t).sha256,
    circuitId: sha(88),
    verify: {
      circuitHash: h512(77),
      contributions: t.steps.slice(1).map((s, i) => {
        if (s.type === 'init') throw new Error('unreachable');
        return {
          index: i + 1, name: s.name, contributionHash: s.contributionHash, type: s.type,
          ...(s.type === 'beacon' ? { beaconHash: s.beaconHash, numIterationsExp: s.numIterationsExp } : {}),
        };
      }),
    },
  };
}

const rules = (t: unknown, o: Observed | undefined, options?: CheckOptions) =>
  [...new Set(checkTranscript(t, o, options).errors.map((e) => e.rule))].sort();
/** A mutable copy, typed loosely: the mutations below produce deliberately broken transcripts. */
const loose = (t: Transcript) => structuredClone(t) as unknown as { [k: string]: any; steps: { [k: string]: any }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('checkTranscript: a faithful ceremony', () => {
  it('passes under the production floors', () => {
    const t = make();
    expect(checkTranscript(t, measured(t))).toEqual({ ok: true, errors: [] });
  });

  it('passes with more contributors than the floor', () => {
    const t = make({ n: 6 });
    expect(checkTranscript(t, measured(t)).ok).toBe(true);
    expect(contributionCount(t)).toBe(6);
  });

  it('rejects a rehearsal beacon under the production floors and accepts it under the rehearsal ones', () => {
    const t = make({ exp: 10 });
    t.policy.minBeaconIterationsExp = 10;
    expect(rules(t, measured(t))).toEqual(['beacon']);
    expect(checkTranscript(t, measured(t), { policy: REHEARSAL })).toEqual({ ok: true, errors: [] });
  });

  it('applies the auditor floor even when the transcript declares itself lenient', () => {
    const t = make({ n: 2 });
    t.policy.minContributors = 1;
    expect(rules(t, measured(t))).toEqual(['count']);
  });

  it('exports floors the plan names', () => {
    expect(PRODUCTION_POLICY).toEqual({ minContributors: 3, minBeaconIterationsExp: 20 });
  });
});

describe('checkTranscript: one rule at a time', () => {
  type Mutation = [label: string, rule: string, mutate: (t: ReturnType<typeof loose>, o: Observed) => void];
  const cases: Mutation[] = [
    ['a step whose input is not the previous output', 'chain', (t) => { t.steps[2]!['inputSha256'] = sha(5); }],
    ['a step that changed nothing (output equals input)', 'chain', (t) => { t.steps[2]!['sha256'] = t.steps[2]!['inputSha256']; }],
    ['the first step is not init', 'chain', (t) => { t.steps[0]!['type'] = 'contribution'; }],
    ['two contributors with the same name, case aside', 'names', (t, o) => { t.steps[2]!['name'] = 'PERSON 1'; o.verify!.contributions[1]!.name = 'PERSON 1'; }],
    ['a name that tries to add a line', 'names', (t) => { t.steps[1]!['name'] = 'Eve\ncontribution #9 Mallory'; }],
    ['a name with a colon', 'names', (t) => { t.steps[1]!['name'] = 'a:b'; }],
    ['two steps with the same contribution hash', 'hashes', (t) => { t.steps[2]!['contributionHash'] = t.steps[1]!['contributionHash']; }],
    ['a contribution hash of the wrong length', 'hashes', (t) => { t.steps[1]!['contributionHash'] = 'ab'; }],
    ['no beacon step', 'beacon', (t) => { t.steps.pop(); t['final'] = undefined; }],
    ['a beacon that is not the last step', 'beacon', (t) => { t.steps.splice(2, 0, { ...t.steps[4]! }); }],
    ['two beacons', 'beacon', (t) => { t.steps.push({ ...t.steps[4], name: 'Another beacon' }); }],
    ['a beacon value in capitals', 'beacon', (t) => { t.steps[4]!['beaconHash'] = 'AB'.repeat(32); }],
    ['a beacon value of odd length', 'beacon', (t) => { t.steps[4]!['beaconHash'] = 'abc'; }],
    ['a beacon of 256 bytes', 'beacon', (t) => { t.steps[4]!['beaconHash'] = 'ab'.repeat(256); }],
    ['a beacon exponent below the floor', 'beacon', (t) => { t.steps[4]!['numIterationsExp'] = 19; }],
    ['a beacon exponent above 63', 'beacon', (t) => { t.steps[4]!['numIterationsExp'] = 64; }],
    ['a beacon without its source', 'beacon', (t) => { t.steps[4]!['beaconSource'] = ''; }],
    ['a policy without a beacon rule', 'policy', (t) => { t.policy['beaconRule'] = ' '; }],
    ['a step dated before the one before it', 'time', (t) => { t.steps[3]!['at'] = at(0); }],
    ['a date that is not UTC ISO', 'time', (t) => { t.steps[1]!['at'] = 'yesterday'; }],
    ['a file name that points out of the folder', 'shape', (t) => { t.steps[1]!['file'] = '../circuit_0001.zkey'; }],
    ['an unknown step type', 'shape', (t) => { t.steps[1]!['type'] = 'wish'; }],
    ['the r1cs measured is another circuit', 'observed', (_t, o) => { o.r1csSha256 = sha(9); }],
    ['the phase 1 file measured is another', 'observed', (_t, o) => { o.ptauSha256 = sha(9); }],
    ['the key measured is not the last step', 'observed', (_t, o) => { o.zkeySha256 = sha(9); }],
    ['the key holds one contribution fewer', 'observed', (_t, o) => { o.verify!.contributions.pop(); }],
    ['the key holds one contribution more', 'observed', (_t, o) => { o.verify!.contributions.push({ index: 5, name: 'X', contributionHash: h512(9), type: 'contribution' }); }],
    ['a valid chain that is not the listed one (a fork)', 'observed', (_t, o) => { o.verify!.contributions[1]!.contributionHash = h512(999); }],
    ['the key names another contributor', 'observed', (_t, o) => { o.verify!.contributions[0]!.name = 'Someone else'; }],
    ['a beacon with another value in the key', 'observed', (_t, o) => { o.verify!.contributions[3]!.beaconHash = 'cd'.repeat(32); }],
    ['a beacon with another exponent in the key', 'observed', (_t, o) => { o.verify!.contributions[3]!.numIterationsExp = 21; }],
    ['a beacon that is a plain contribution in the key', 'observed', (_t, o) => { o.verify!.contributions[3]!.type = 'contribution'; }],
    ['the circuit hash of the key is another', 'observed', (_t, o) => { o.verify!.circuitHash = h512(1); }],
    ['the exported key is not the listed one', 'observed', (_t, o) => { o.circuitId = sha(9); }],
    ['no exported key measured', 'observed', (_t, o) => { delete o.circuitId; }],
    ['no verification result at all', 'observed', (_t, o) => { delete o.verify; }],
    ['final names another key file', 'final', (t) => { t['final'].zkeySha256 = sha(9); }],
    ['final circuit id malformed', 'final', (t, o) => { t['final'].circuitId = 'x'; o.circuitId = 'x'; }],
    ['no final section', 'final', (t) => { t['final'] = undefined; }],
  ];

  for (const [label, rule, mutate] of cases) {
    it(`flags ${label}`, () => {
      const base = make();
      const t = loose(base);
      const o = structuredClone(measured(base));
      mutate(t, o);
      expect(rules(t, o)).toContain(rule);
      expect(checkTranscript(t, o).ok).toBe(false);
    });
  }

  it('flags a phase 1 file that is not the one the auditor trusts', () => {
    const t = make();
    expect(rules(t, measured(t), { expectPtauSha256: sha(3) })).toEqual(['ptau']);
  });

  it('flags a ceremony with too few contributions', () => {
    const t = make({ n: 2 });
    expect(rules(t, measured(t))).toEqual(['count']);
  });

  it('reports every problem, not only the first', () => {
    const t = loose(make());
    t.steps[1]!['name'] = 'bad:name';
    t.steps[2]!['inputSha256'] = sha(9);
    expect(checkTranscript(t, undefined).errors.length).toBeGreaterThanOrEqual(3);
  });

  it('refuses anything that is not a transcript, without throwing', () => {
    for (const bad of [null, 7, 'x', [], {}, { kind: 'veil.ceremony/1', v: 2 }]) expect(checkTranscript(bad).ok).toBe(false);
  });
});

describe('checkTranscript: an open ceremony (a contributor checking before they add theirs)', () => {
  it('needs no beacon, count, final section or verification result', () => {
    const t = make({ n: 2, beacon: false, final: false });
    expect(checkTranscript(t, { ptauSha256: t.ptau.sha256, r1csSha256: t.circuit.r1cs.sha256, zkeySha256: tipOf(t).sha256 }, { partial: true })).toEqual({ ok: true, errors: [] });
    expect(isClosed(t)).toBe(false);
  });

  it('still rejects a broken chain and a verification result that disagrees', () => {
    const t = make({ n: 2, beacon: false, final: false });
    const o = { ...measured(t), verify: { circuitHash: h512(77), contributions: [{ index: 1, name: 'Person 1', contributionHash: h512(404), type: 'contribution' as const }] } };
    expect(rules(t, o, { partial: true })).toEqual(['observed']);
    const broken = loose(t);
    broken.steps[2]!['inputSha256'] = sha(5);
    expect(rules(broken, undefined, { partial: true })).toEqual(['chain']);
  });

  it('is closed once a beacon step exists', () => {
    expect(isClosed(make())).toBe(true);
  });
});

describe('builders', () => {
  it('withStep and withFinal return new objects and leave the old one alone', () => {
    const t = make({ n: 1, beacon: false, final: false });
    const t2 = withStep(t, { type: 'contribution', name: 'Z', file: 'circuit_0002.zkey', inputSha256: sha(101), sha256: sha(102), contributionHash: h512(2), at: at(2) });
    expect(t.steps).toHaveLength(2);
    expect(t2.steps).toHaveLength(3);
    expect(withFinal(t2, { zkeySha256: sha(102), circuitHash: h512(1), circuitId: sha(1) }).final?.circuitId).toBe(sha(1));
    expect(t2.final).toBeUndefined();
  });

  it('the attestation names the hash, the input and the output, and the beacon', () => {
    const t = make();
    const c = attestationText(t, 2);
    expect(c).toContain('name: Person 2');
    expect(c).toContain(`contribution hash:  ${h512(2)}`);
    expect(c).toContain(`input zkey sha256:  ${sha(101)}`);
    expect(c).toContain(`output zkey sha256: ${sha(102)}`);
    expect(attestationText(t, 4)).toContain('beacon: ' + 'ab'.repeat(32));
    expect(() => attestationText(t, 0)).toThrow();
  });

  it('accepts contributor names that are one plain line and no others', () => {
    for (const ok of ['Ada', 'Ada L. (Acme)', 'Ünal Çelik', 'a@b.org', "O'Neil", 'x'.repeat(64), '𝐀'.repeat(32)]) expect(validContributorName(ok), ok).toBe(true);
    for (const bad of ['', ' Ada', 'Ada ', 'a\nb', 'a:b', 'a#b', '-x', 'x'.repeat(65), '𝐀'.repeat(33), 7, undefined]) expect(validContributorName(bad), String(bad)).toBe(false);
  });

  it('normalizes a beacon value the way snarkjs wants it', () => {
    expect(normalizeBeaconHex('0xABcd')).toBe('abcd');
    expect(normalizeBeaconHex(' 00ff ')).toBe('00ff');
    for (const bad of ['', 'abc', 'zz', '0x', 'ab'.repeat(256), 12, undefined]) expect(normalizeBeaconHex(bad), String(bad)).toBeUndefined();
  });
});

// Real output of `verifyFromR1cs(..., logger)` info messages, trimmed to what follows "Circuit Hash:" (the lines before it,
// "Reading r1cs" and the lower-case "Circuit hash:" that newZKey prints, are ignored by the parser and appear here too).
const WORDS = (a: string, b: string, c: string, d: string) => `\t\t${a}\n\t\t${b}\n\t\t${c}\n\t\t${d}`;
const CIRCUIT = WORDS('7fa4c9f9 ac2a51ec c7f0791f 5a877d7f', 'c49e86ca 3e244938 8c7be3c5 e1f009c0', '3819fb0a e3c2633f 41355414 d248a3f9', 'ecf1cde1 fd9b207d a8f7afb8 8d9bd54b');
const BEACON_HASH = WORDS('77f37311 c323b11d 4997da41 c38c22e3', '0aa7cbd0 07c07df8 2f9bf4b0 314a926e', '496cc1de 9914efef 68f89da3 92af454d', 'bf8e174b c276d457 c4fc56ce e61ff8c4');
const ONE_HASH = WORDS('e92a6829 025c4598 1e351aab a30aa1dc', '0dd93035 a384cbb9 0e764f88 48f163d4', 'b29fdeaf 2b7d8406 80149b65 d953e197', '431383a2 4593d13a 6ca038cc a4375c97');
const SEP = '-------------------------';
const BEACON_VALUE = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const REAL = [
  'Reading r1cs',
  'Circuit hash: \n' + CIRCUIT,
  'Circuit Hash: \n' + CIRCUIT,
  SEP,
  'contribution #2 beacon:\n' + BEACON_HASH,
  `Beacon generator: ${BEACON_VALUE}`,
  'Beacon iterations Exp: 10',
  SEP,
  'contribution #1 A one:\n' + ONE_HASH,
  SEP,
  'ZKey Ok!',
];

describe('parseVerifyLog', () => {
  it('reads real snarkjs 0.8.0 output, oldest contribution first', () => {
    const r = parseVerifyLog(REAL);
    expect(r.circuitHash).toBe('7fa4c9f9ac2a51ecc7f0791f5a877d7fc49e86ca3e2449388c7be3c5e1f009c03819fb0ae3c2633f41355414d248a3f9ecf1cde1fd9b207da8f7afb88d9bd54b');
    expect(r.circuitHash).toHaveLength(128);
    expect(r.contributions).toEqual([
      { index: 1, name: 'A one', contributionHash: 'e92a6829025c45981e351aaba30aa1dc0dd93035a384cbb90e764f8848f163d4b29fdeaf2b7d840680149b65d953e197431383a24593d13a6ca038cca4375c97', type: 'contribution' },
      { index: 2, name: 'beacon', contributionHash: '77f37311c323b11d4997da41c38c22e30aa7cbd007c07df82f9bf4b0314a926e496cc1de9914efef68f89da392af454dbf8e174bc276d457c4fc56cee61ff8c4', type: 'beacon', beaconHash: BEACON_VALUE, numIterationsExp: 10 },
    ]);
  });

  it('reads a key with no contribution, and a name that is empty or has a colon', () => {
    expect(parseVerifyLog(['Circuit Hash: \n' + CIRCUIT, SEP, 'ZKey Ok!']).contributions).toEqual([]);
    const r = parseVerifyLog(['Circuit Hash: \n' + CIRCUIT, SEP, 'contribution #1 :\n' + ONE_HASH, SEP, 'ZKey Ok!']);
    expect(r.contributions[0]?.name).toBe('');
    const c = parseVerifyLog(['Circuit Hash: \n' + CIRCUIT, SEP, 'contribution #1 a: b:\n' + ONE_HASH, SEP, 'ZKey Ok!']);
    expect(c.contributions[0]?.name).toBe('a: b');
  });

  const without = (drop: (m: string, i: number) => boolean) => REAL.filter((m, i) => !drop(m, i));
  const throwing: [string, string[]][] = [
    ['no circuit hash', without((m) => m.startsWith('Circuit Hash'))],
    ['no closing line', without((m) => m === 'ZKey Ok!')],
    ['contributions numbered the wrong way round', REAL.map((m) => m.replace('#2 beacon', '#9 beacon'))],
    ['a duplicated block (same number twice)', [...REAL.slice(0, 8), 'contribution #2 clone:\n' + ONE_HASH, ...REAL.slice(8)]],
    ['a beacon without its exponent line', without((m) => m.startsWith('Beacon iterations'))],
    ['an unknown line between blocks', [...REAL.slice(0, 7), 'WARNING something', ...REAL.slice(7)]],
    ['a block without its separator', without((_m, i) => i === 7)],
    ['a hash block of three lines', REAL.map((m) => m.replace(/\n\t\t[0-9a-f ]+$/, ''))],
    ['non-hex hash words', REAL.map((m) => m.replace('e92a6829', 'zzzzzzzz'))],
  ];
  for (const [label, messages] of throwing) {
    it(`throws on ${label}`, () => expect(() => parseVerifyLog(messages)).toThrow(/verify log/));
  }

  it('cannot be made to show an extra contributor by a name (the log line then stops matching)', () => {
    const evil = `Eve:\n${ONE_HASH}\n${SEP}\ncontribution #1 Mallory`;
    const messages = ['Circuit Hash: \n' + CIRCUIT, SEP, `contribution #1 ${evil}:\n${BEACON_HASH}`, SEP, 'ZKey Ok!'];
    expect(() => parseVerifyLog(messages)).toThrow(/verify log/);
  });
});
