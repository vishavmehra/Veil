// The offline check of a verified-date file (roadmap §2.2 item 10, the open verifier): every check a stranger can make with
// the file, a public key and the pinned verification key, and what each failure looks like. Real Poseidon and Ed25519
// (packages/crypto); the pairing check is a stand-in here (the real one runs in test/verifier).
import { describe, expect, it } from 'vitest';
import { hashNode, orgIdOf, sha256Hex, unhex, utf8, verify } from '@veil/crypto';
import { canonicalJson, headSigningFields, makeAnchorRecord, type DateFile, type Head } from '@veil/core';
import { parseDateFile, parseDateFileText } from '../../packages/core/src/verify/date-file-parse';
import {
  verifyDateFile,
  verifyDateFileText,
  type CheckId,
  type DateFilePrims,
  type DateFileVerdict,
} from '../../packages/core/src/verify/date-file';
import { CIRCUIT_ID, GOOD_PROOF, leafHashOf, makeDateFile, signedHead } from '../helpers/date-file';

const prims = (over: Partial<DateFilePrims> = {}): DateFilePrims => ({
  sha256Hex,
  hashNode,
  leafHash: leafHashOf,
  headSigOk: (signKey, head) => verify(unhex(head.sig), utf8(canonicalJson(headSigningFields(head))), unhex(signKey)),
  orgOf: (signKey) => orgIdOf(unhex(signKey)),
  circuitIds: [CIRCUIT_ID],
  verifyProof: (_signals, proof) => Promise.resolve(JSON.stringify(proof) === JSON.stringify(GOOD_PROOF)),
  ...over,
});

const failed = (v: DateFileVerdict): string[] => v.checks.filter((c) => c.status === 'fail').map((c) => `${c.of}:${c.id}`);
const statusOf = (v: DateFileVerdict, id: CheckId, of: 'date' | 'sub' = 'date') => v.checks.find((c) => c.id === id && c.of === of)?.status;
const clone = (f: DateFile): DateFile => JSON.parse(JSON.stringify(f)) as DateFile;

describe('a well-formed file', () => {
  it('passes every check that can run, and reports the facts it stands on', async () => {
    const { file } = makeDateFile();
    const v = await verifyDateFile(file, prims());
    expect(failed(v)).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.checks.filter((c) => c.status === 'pass').map((c) => c.id)).toEqual([
      'key', 'signature', 'inclusion', 'commitment', 'step', 'circuit', 'proof',
    ]);
    expect(v.facts).toEqual({
      boundDays: 7,
      milestoneRef: '424242',
      org: file.proof.head.org,
      planDay: file.proof.leaf.sourceAt,
      headSize: 9,
      circuitId: CIRCUIT_ID,
    });
  });

  it('says "skipped" for what it was not given, never "pass"', async () => {
    const v = await verifyDateFile(makeDateFile().file, prims());
    expect(statusOf(v, 'history')).toBe('skipped');
    expect(statusOf(v, 'anchor')).toBe('skipped');
    expect(v.checks.some((c) => c.of === 'sub')).toBe(false);
  });

  it('parses from text and from the object, and only as exactly this shape', async () => {
    const { file } = makeDateFile();
    const text = JSON.stringify(file);
    expect(parseDateFile(file)).toEqual(file);
    expect(parseDateFileText(text)).toEqual(file);
    expect((await verifyDateFileText(text, prims())).ok).toBe(true);
  });
});

describe('a file that was changed', () => {
  it('fails the signature and the key check when another key is named', async () => {
    const { file } = makeDateFile();
    const other = makeDateFile({ byte: 2 }).file;
    const v = await verifyDateFile({ ...file, signKey: other.signKey }, prims());
    expect(failed(v)).toEqual(['date:key', 'date:signature']);
  });

  it('fails the signature when any signed head field is changed, and the inclusion when the size moves', async () => {
    const { file } = makeDateFile();
    for (const change of [{ root: '999' }, { at: '2026-12-18T00:00:00.000Z' }, { org: 'e'.repeat(32) }]) {
      const f = clone(file);
      f.proof.head = { ...f.proof.head, ...change };
      expect(failed(await verifyDateFile(f, prims())), JSON.stringify(change)).toContain('date:signature');
    }
    const f = clone(file);
    f.proof.head = { ...f.proof.head, size: f.proof.head.size + 1 };
    const v = await verifyDateFile(f, prims());
    expect(failed(v)).toContain('date:signature');
    expect(failed(v)).toContain('date:inclusion');
  });

  it('fails the inclusion when the leaf, its salt or its position is changed', async () => {
    const { file } = makeDateFile();
    for (const leaf of [{ subject: 'snap-9' }, { salt: '0'.repeat(32) }, { sourceAt: file.proof.leaf.sourceAt + 1 }, { seq: 4 }]) {
      const f = clone(file);
      f.proof.leaf = { ...f.proof.leaf, ...leaf };
      expect(failed(await verifyDateFile(f, prims())), JSON.stringify(leaf)).toContain('date:inclusion');
    }
  });

  it('fails the commitment check when the proof is about a different plan than the leaf in the log', async () => {
    const { file } = makeDateFile();
    const f = clone(file);
    f.proof.commitment = '999';
    f.proof.publicSignals[0] = '999';
    expect(failed(await verifyDateFile(f, prims()))).toEqual(['date:commitment']);
    const g = clone(file);
    g.proof.publicSignals[0] = '999'; // the proof's own first signal is not the commitment it names
    expect(failed(await verifyDateFile(g, prims()))).toEqual(['date:commitment']);
  });

  it('fails the commitment check when the leaf is not a schedule snapshot', async () => {
    const { file } = makeDateFile({ snapAt: 5 });
    const f = clone(file);
    const other = makeDateFile({ snapAt: 5 });
    // Leaf 6 of the same log, with its own valid path: in the log, but not a plan.
    f.proof.leaf = other.log.leaves[6]!;
    f.proof.snapshotLeaf = { ...f.proof.snapshotLeaf, seq: 6 };
    expect(failed(await verifyDateFile(f, prims()))).toContain('date:commitment');
  });

  it('fails the step check when the date is not a rung of the ladder or is not the one the proof states', async () => {
    const { file } = makeDateFile();
    const offLadder = clone(file);
    offLadder.proof.boundDays = 6;
    offLadder.proof.publicSignals[3] = '6';
    expect(failed(await verifyDateFile(offLadder, prims()))).toEqual(['date:step']);
    const mismatch = clone(file);
    mismatch.proof.boundDays = 5; // the headline number differs from the one in the proof's signals (7)
    expect(failed(await verifyDateFile(mismatch, prims()))).toEqual(['date:step']);
  });

  // P1 item 3: the verifier holds one key per circuit (parallel, staffed) and checks each proof against the key its id names.
  it('accepts a proof for any key it holds, checks it against that key, and reports which one', async () => {
    const { file } = makeDateFile();
    const asked: string[] = [];
    const two = prims({
      circuitIds: ['d'.repeat(64), CIRCUIT_ID],
      verifyProof: (_signals, proof, circuitId) => {
        asked.push(circuitId);
        return Promise.resolve(circuitId === CIRCUIT_ID && JSON.stringify(proof) === JSON.stringify(GOOD_PROOF));
      },
    });
    const v = await verifyDateFile(file, two);
    expect(failed(v)).toEqual([]);
    expect(asked).toEqual([CIRCUIT_ID]);
    expect(v.facts?.circuitId).toBe(CIRCUIT_ID);
    const f = clone(file);
    f.proof.circuitId = 'd'.repeat(64); // a key it holds, but not the one this proof was made for
    expect(failed(await verifyDateFile(f, two))).toEqual(['date:proof']);
  });

  it('fails the circuit check for a verification key it does not hold', async () => {
    const { file } = makeDateFile();
    const f = clone(file);
    f.proof.circuitId = 'd'.repeat(64);
    expect(failed(await verifyDateFile(f, prims()))).toEqual(['date:circuit']);
  });

  it('fails the proof check when the pairing check says no, throws, or is handed something unreadable; it never throws', async () => {
    const { file } = makeDateFile();
    const no = await verifyDateFile(file, prims({ verifyProof: () => Promise.resolve(false) }));
    expect(failed(no)).toEqual(['date:proof']);
    const boom = await verifyDateFile(file, prims({ verifyProof: () => Promise.reject(new Error('unreadable')) }));
    expect(failed(boom)).toEqual(['date:proof']);
    const sync = await verifyDateFile(file, prims({ verifyProof: () => { throw new Error('sync'); } }));
    expect(failed(sync)).toEqual(['date:proof']);
    expect(no.facts).toBeUndefined(); // a failing file states no date
  });

  it('names why each check failed, in a fixed code that holds nothing from the file', async () => {
    const { file } = makeDateFile();
    const reason = (v: DateFileVerdict, id: CheckId): string | undefined => v.checks.find((c) => c.id === id)?.reason;
    const offLadder = clone(file);
    offLadder.proof.boundDays = 6;
    offLadder.proof.publicSignals[3] = '6';
    expect(reason(await verifyDateFile(offLadder, prims()), 'step')).toBe('not-a-ladder-step');
    const differs = clone(file);
    differs.proof.boundDays = 5;
    expect(reason(await verifyDateFile(differs, prims()), 'step')).toBe('differs-from-the-proof');
    const other = clone(file);
    other.proof.circuitId = 'd'.repeat(64);
    expect(reason(await verifyDateFile(other, prims()), 'circuit')).toBe('unknown-circuit');
    expect(reason(await verifyDateFile(file, prims({ verifyProof: () => Promise.resolve(false) })), 'proof')).toBe('does-not-verify');
    const swapped = { ...file, signKey: makeDateFile({ byte: 2 }).file.signKey };
    expect(reason(await verifyDateFile(swapped, prims()), 'key')).toBe('key-is-not-the-owner');
    expect(reason(await verifyDateFile(swapped, prims()), 'signature')).toBe('bad-signature');
  });

  it('shows every failure it can find, not only the first', async () => {
    const { file } = makeDateFile();
    const f = clone(file);
    f.proof.head = { ...f.proof.head, root: '5' };
    f.proof.circuitId = 'd'.repeat(64);
    const v = await verifyDateFile(f, prims({ verifyProof: () => Promise.resolve(false) }));
    expect(failed(v)).toEqual(['date:signature', 'date:inclusion', 'date:circuit', 'date:proof']);
  });
});

describe('history against a head you already hold', () => {
  it('passes when the file head extends the earlier one, and when it is the same head', async () => {
    const { file, earlier } = makeDateFile();
    expect(statusOf(await verifyDateFile(file, prims(), { pinned: earlier }), 'history')).toBe('pass');
    expect(statusOf(await verifyDateFile(file, prims(), { pinned: file.proof.head }), 'history')).toBe('pass');
  });

  it('fails when the file head is smaller, is another history of the same size, or the path is missing or wrong', async () => {
    const { file, earlier, log } = makeDateFile();
    const bigger = signedHead(log.key, [...log.hashes, 11n, 12n], '2026-12-17T12:00:00.000Z');
    const rollback = await verifyDateFile(file, prims(), { pinned: bigger });
    expect(rollback.checks.find((c) => c.id === 'history')).toMatchObject({ status: 'fail', reason: 'rollback' });

    const fork = makeDateFile({ commitment: '777' }); // same key, same size, other content
    const sameSize = await verifyDateFile(file, prims(), { pinned: fork.file.proof.head });
    expect(sameSize.checks.find((c) => c.id === 'history')).toMatchObject({ status: 'fail', reason: 'root-mismatch' });

    const noPath = clone(file);
    delete noPath.proof.consistency;
    const missing = await verifyDateFile(noPath, prims(), { pinned: earlier });
    expect(missing.checks.find((c) => c.id === 'history')).toMatchObject({ status: 'fail', reason: 'missing-proof' });

    const wrongPath = clone(file);
    wrongPath.proof.consistency = { ...wrongPath.proof.consistency!, path: wrongPath.proof.consistency!.path.map(() => '1') };
    const bad = await verifyDateFile(wrongPath, prims(), { pinned: earlier });
    expect(bad.checks.find((c) => c.id === 'history')).toMatchObject({ status: 'fail', reason: 'inconsistent' });
  });

  it('does not accept the other company\'s head as history', async () => {
    const { file } = makeDateFile();
    const stranger = makeDateFile({ byte: 2, size: 3, snapAt: 1, earlierSize: 2 }).file.proof.head;
    expect(statusOf(await verifyDateFile(file, prims(), { pinned: stranger }), 'history')).toBe('fail');
  });
});

describe('a public anchor', () => {
  it('passes for the head it was made for and reports the service time', async () => {
    const { file } = makeDateFile();
    const anchor = makeAnchorRecord(file.proof.head, 'ots', 'tx:1', '2026-12-17T10:30:00.000Z', sha256Hex);
    const v = await verifyDateFile({ ...file, anchor }, prims());
    expect(statusOf(v, 'anchor')).toBe('pass');
    expect(v.facts?.anchor).toEqual({ service: 'ots', ref: 'tx:1', anchoredAt: '2026-12-17T10:30:00.000Z' });
  });

  it('fails for another head, and for something that is not a record', async () => {
    const { file } = makeDateFile();
    const other: Head = { ...file.proof.head, size: 8 };
    const anchor = makeAnchorRecord(other, 'ots', 'tx:1', '2026-12-17T10:30:00.000Z', sha256Hex);
    const v = await verifyDateFile({ ...file, anchor }, prims());
    expect(v.checks.find((c) => c.id === 'anchor')).toMatchObject({ status: 'fail', reason: 'digest-mismatch' });
    expect(parseDateFile({ ...file, anchor: { v: 1 } })).toBeUndefined();
  });
});

describe('a sub-supplier date inside the file (two hops)', () => {
  const withSub = (subDays: number, ownDays = 14) => {
    const own = makeDateFile({ byte: 1, days: ownDays });
    const sub = makeDateFile({ byte: 3, size: 6, snapAt: 2, days: subDays, commitment: '55555' });
    const file: DateFile = { ...own.file, upstream: { proof: sub.file.proof, signKey: sub.file.signKey } };
    return { file, sub };
  };

  it('is checked the same way and reported apart', async () => {
    const { file } = withSub(7);
    const v = await verifyDateFile(file, prims());
    expect(failed(v)).toEqual([]);
    expect(statusOf(v, 'proof', 'sub')).toBe('pass');
    expect(statusOf(v, 'signature', 'sub')).toBe('pass');
    expect(statusOf(v, 'chain', 'sub')).toBe('pass');
    expect(v.facts?.sub).toEqual({ boundDays: 7, org: file.upstream?.proof.head.org });
  });

  it('fails when the sub-supplier date does not check, or is later than the supplier\'s own, or is the supplier itself', async () => {
    const bad = withSub(7).file;
    const f = clone(bad);
    f.upstream!.proof.head = { ...f.upstream!.proof.head, root: '9' };
    expect(failed(await verifyDateFile(f, prims()))).toContain('sub:signature');

    const later = withSub(21, 14).file; // sub 21 days, own 14: contradicts "includes"
    expect(failed(await verifyDateFile(later, prims()))).toEqual(['sub:chain']);

    const own = makeDateFile({ byte: 1, days: 14 }).file;
    const self: DateFile = { ...own, upstream: { proof: own.proof, signKey: own.signKey } };
    expect(failed(await verifyDateFile(self, prims()))).toEqual(['sub:chain']);
  });

  it('is refused when it has a sub-supplier date of its own: two hops is the most', () => {
    const { file } = withSub(7);
    const nested = clone(file) as unknown as { upstream: { proof: Record<string, unknown> } };
    nested.upstream.proof['upstream'] = { proof: file.proof, signKey: file.signKey };
    // A deeper `upstream` would be read by nothing and checked by nothing, so the file is refused rather than half-checked.
    expect(parseDateFile(nested)).toBeUndefined();
  });
});

describe('a file that is not a file', () => {
  it('is one failed "file" check, for text that is not JSON, not this shape or not this version', async () => {
    const { file } = makeDateFile();
    const cases: string[] = [
      'not json',
      '[]',
      '{}',
      JSON.stringify({ ...file, v: 2 }),
      JSON.stringify({ ...file, signKey: 'zz' }),
      JSON.stringify({ ...file, proof: { ...file.proof, publicSignals: ['1'] } }),
      JSON.stringify({ ...file, proof: { ...file.proof, head: { ...file.proof.head, sig: 'ab' } } }),
      JSON.stringify({ ...file, proof: { ...file.proof, leaf: { ...file.proof.leaf, type: 'made.up' } } }),
      JSON.stringify({ ...file, proof: { ...file.proof, snapshotLeaf: { seq: 1, size: 2, path: ['01'] } } }),
    ];
    for (const text of cases) {
      const v = await verifyDateFileText(text, prims());
      expect(v, text.slice(0, 40)).toMatchObject({ ok: false, checks: [{ id: 'file', of: 'date', status: 'fail' }] });
    }
  });

  it('never throws on a file that parses but is hostile to the arithmetic', async () => {
    const { file } = makeDateFile();
    const hostile = clone(file);
    hostile.proof.head = { ...hostile.proof.head, size: 2 ** 53 - 1, root: '9'.repeat(79) };
    hostile.proof.snapshotLeaf = { seq: 0, size: 2 ** 53 - 1, path: Array.from({ length: 64 }, () => '1') };
    const v = await verifyDateFile(hostile, prims());
    expect(v.ok).toBe(false);
  });
});
