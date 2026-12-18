// The open verifier on the sample files it ships, with the real Groth16 check from snarkjs's browser script: what passes,
// and what each kind of change does to it. The samples were made by `test/circuits/verifier.examples.test.ts` on the real
// flow; if the circuit is rebuilt they must be made again (the pinned-key test below fails first). `verified-date.json` is
// proved with the circuit the build ships (BOUND_CIRCUIT); `verified-date-parallel.json` is the earlier parallel sample,
// kept so the page is shown to still check a date from a site on an earlier version of Veil.
import { describe, expect, it } from 'vitest';
import { BOUND_CIRCUIT } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import circuitIdText from '../../circuits/build/circuitId.txt?raw';
import staffedCircuitIdText from '../../circuits/build/circuitId_staffed.txt?raw';
import { PINNED_CIRCUIT_ID as BACKEND_PINNED_ID, PINNED_STAFFED_CIRCUIT_ID as BACKEND_STAFFED_ID } from '../../src/store/vkey';
import { PROVER_FILES } from '../../static/shared/prover-assets';
import earlierText from '../../verifier/examples/earlier-history-fingerprint.json?raw';
import dateText from '../../verifier/examples/verified-date.json?raw';
import parallelDateText from '../../verifier/examples/verified-date-parallel.json?raw';
import transcriptText from '../../verifier/examples/transcript.json?raw';
import { checkTranscriptText, circuitOfId, makeVerifier, PINNED_KEYS } from '../../verifier/check';
import { groth16Verifier } from '../../verifier/snark';
import { browserSnarkjs } from './browser-snarkjs';

const verifier = makeVerifier(browserSnarkjs);
type Doc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test edits of parsed sample files
const doc = (text: string): Doc => JSON.parse(text) as Doc;
const date = (edit: (d: Doc) => void): string => {
  const d = doc(dateText);
  edit(d);
  return JSON.stringify(d);
};
const failedIds = async (text: string, earlier?: string): Promise<string[]> =>
  (await verifier.checkDateFile(text, earlier)).verdict.checks.filter((c) => c.status === 'fail').map((c) => c.id);

const keyOf = (circuit: 'parallel' | 'staffed') => {
  const k = PINNED_KEYS.find((p) => p.circuit === circuit);
  if (k === undefined) throw new Error(`no pinned ${circuit} key`);
  return k;
};

describe('the keys this page holds', () => {
  it('are the ones the app pins: the same ids in the build and the backend, and the hash of their bytes', () => {
    expect(PINNED_KEYS.map((k) => k.circuit)).toEqual(['parallel', 'staffed']);
    expect(keyOf('parallel').id).toBe(circuitIdText.trim());
    expect(keyOf('parallel').id).toBe(BACKEND_PINNED_ID);
    expect(keyOf('staffed').id).toBe(staffedCircuitIdText.trim());
    expect(keyOf('staffed').id).toBe(BACKEND_STAFFED_ID);
    for (const k of PINNED_KEYS) expect(sha256Hex(k.text), k.circuit).toBe(k.id);
  });

  it('include the key of the circuit the browser prover ships', () => {
    expect(keyOf(BOUND_CIRCUIT).id).toBe(PROVER_FILES.vkeySha256);
  });

  it('name the circuit of each pinned id, and no circuit for any other id', () => {
    expect(circuitOfId(keyOf('parallel').id)).toBe('parallel');
    expect(circuitOfId(keyOf('staffed').id)).toBe('staffed');
    expect(circuitOfId('c'.repeat(64))).toBeUndefined();
  });

  it('refuse a real proof under any other key, including the other pinned one', async () => {
    for (const text of [dateText, parallelDateText]) {
      const d = doc(text);
      const own = PINNED_KEYS.find((k) => k.id === d['proof']['circuitId']);
      if (own === undefined) throw new Error('sample names no pinned key');
      const key = JSON.parse(own.text) as { IC: unknown[] };
      const [ic0, ic1, ...rest] = key.IC;
      const signals = d['proof']['publicSignals'] as string[];
      expect(await groth16Verifier(browserSnarkjs, { ...key, IC: [ic1, ic0, ...rest] })(signals, d['proof']['proof'])).toBe(false);
      expect(await groth16Verifier(browserSnarkjs, key)(signals, d['proof']['proof'])).toBe(true);
      const otherPinned = PINNED_KEYS.find((k) => k.id !== own.id);
      if (otherPinned === undefined) throw new Error('only one pinned key');
      expect(await groth16Verifier(browserSnarkjs, JSON.parse(otherPinned.text) as unknown)(signals, d['proof']['proof'])).toBe(false);
    }
  });
});

describe('the sample files, by circuit', () => {
  it('the shipped sample is proved with the circuit the build ships', () => {
    expect(doc(dateText)['proof']['circuitId']).toBe(keyOf(BOUND_CIRCUIT).id);
  });

  it('a date proved with the parallel circuit still passes every check, and says which key it was checked against', async () => {
    const { verdict } = await verifier.checkDateFile(parallelDateText);
    expect(verdict.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(verdict.ok).toBe(true);
    expect(verdict.facts?.circuitId).toBe(keyOf('parallel').id);
    expect(verdict.facts?.boundDays).toBe(5);
  });

  it('fails the pairing check, and only that, when a proof is relabelled as the other pinned circuit', async () => {
    const other = BOUND_CIRCUIT === 'staffed' ? 'parallel' : 'staffed';
    expect(await failedIds(date((d) => { d['proof']['circuitId'] = keyOf(other).id; }))).toEqual(['proof']);
  });
});

describe('the sample verified-date file', () => {
  it('passes every check, including the history it extends, and states the date', async () => {
    const { verdict, earlierInvalid } = await verifier.checkDateFile(dateText, earlierText);
    expect(earlierInvalid).toBe(false);
    expect(verdict.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(verdict.ok).toBe(true);
    expect(verdict.checks.map((c) => `${c.id}:${c.status}`)).toEqual([
      'key:pass', 'signature:pass', 'inclusion:pass', 'commitment:pass', 'step:pass', 'circuit:pass', 'proof:pass',
      'history:pass', 'anchor:skipped',
    ]);
    expect(verdict.facts?.boundDays).toBe(5);
    expect(verdict.facts?.circuitId).toBe(keyOf(BOUND_CIRCUIT).id);
  });

  it('passes without the earlier head too, with history shown as not checked', async () => {
    const { verdict } = await verifier.checkDateFile(dateText);
    expect(verdict.ok).toBe(true);
    expect(verdict.checks.find((c) => c.id === 'history')?.status).toBe('skipped');
  });

  it('fails the pairing check, and only that, when the date is changed to another step (the signals are what is proved)', async () => {
    const text = date((d) => {
      d['proof']['boundDays'] = 3;
      d['proof']['publicSignals'][3] = '3';
    });
    expect(await failedIds(text)).toEqual(['proof']);
  });

  it('fails the pairing check when the proof itself is changed, or is not a proof', async () => {
    expect(await failedIds(date((d) => { d['proof']['proof']['pi_a'][0] = '1234'; }))).toEqual(['proof']);
    expect(await failedIds(date((d) => { d['proof']['proof'] = { not: 'a proof' }; }))).toEqual(['proof']);
  });

  it('fails the signature and the inclusion when the head is changed, and the key check when another key is named', async () => {
    expect(await failedIds(date((d) => { d['proof']['head']['size'] += 1; }))).toEqual(['signature', 'inclusion']);
    expect(await failedIds(date((d) => { d['signKey'] = 'ab'.repeat(32); }))).toEqual(['key', 'signature']);
  });

  it('fails the history check against a head of another log, and says an earlier file that is not a head was not used', async () => {
    const notAHead = '{"hello": 1}';
    expect(await failedIds(dateText, notAHead)).toEqual([]); // not a head: ignored, not a failure
    expect((await verifier.checkDateFile(dateText, notAHead)).earlierInvalid).toBe(true);
    const wrongOrg = JSON.stringify({ ...doc(earlierText), org: 'f'.repeat(32) });
    expect(await failedIds(dateText, wrongOrg)).toContain('history');
  });

  it('accepts the earlier head as a head file, a verified-date file or an object holding a head', async () => {
    const head = doc(earlierText);
    for (const given of [earlierText, JSON.stringify({ head }), JSON.stringify({ ...doc(dateText), proof: { ...doc(dateText)['proof'], head } })]) {
      expect((await verifier.checkDateFile(dateText, given)).earlierInvalid).toBe(false);
    }
  });

  it('is one failed "file" check when it is not a verified-date file at all', async () => {
    for (const text of ['', 'nope', '{}', transcriptText, earlierText]) {
      const { verdict } = await verifier.checkDateFile(text);
      expect(verdict.ok, text.slice(0, 20)).toBe(false);
      expect(verdict.checks.map((c) => c.id)).toEqual(['file']);
    }
  });
});

describe('the sample transcript', () => {
  it('has an intact chain and counts its entries', () => {
    expect(checkTranscriptText(transcriptText)).toMatchObject({ kind: 'intact', entries: 5, released: 4, refused: 1 });
  });

  it('breaks at the first entry that was changed, moved or removed', () => {
    const t = doc(transcriptText);
    const edit = (f: (e: Doc[]) => void): string => {
      const c = doc(transcriptText);
      f(c['entries'] as Doc[]);
      return JSON.stringify(c);
    };
    expect(checkTranscriptText(edit((e) => { (e[2] as Doc)['answer'] = 0; }))).toEqual({ kind: 'broken', at: 2 });
    expect(checkTranscriptText(edit((e) => { e.splice(1, 1); }))).toEqual({ kind: 'broken', at: 1 });
    expect(checkTranscriptText(edit((e) => { const a = e[1] as Doc; e[1] = e[2] as Doc; e[2] = a; }))).toEqual({ kind: 'broken', at: 1 });
    expect(checkTranscriptText(edit((e) => { (e[0] as Doc)['probeText'] = 'from requests return authorization'; }))).toEqual({ kind: 'broken', at: 0 });
    expect(Array.isArray(t['entries'])).toBe(true);
  });

  it('still passes when the end is cut off, which is what the page says it cannot see', () => {
    const c = doc(transcriptText);
    c['entries'] = (c['entries'] as Doc[]).slice(0, 3);
    expect(checkTranscriptText(JSON.stringify(c))).toMatchObject({ kind: 'intact', entries: 3 });
  });

  it('is invalid when it is not a transcript', () => {
    for (const text of ['', 'nope', '{}', '{"entries": [1]}', dateText]) expect(checkTranscriptText(text), text.slice(0, 20)).toEqual({ kind: 'invalid' });
  });
});
