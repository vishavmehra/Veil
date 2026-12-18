// AT-02 on the backend, on real hashes and real signed heads: a supplier's stored log is altered after the customer
// pinned its head, and every proof the supplier can then produce for the altered part fails at the customer.
// `test/core/log.tamper.test.ts` covers the proof functions (a changed path, leaf, root, size, order). What it cannot
// show is the stored record: this does. It edits the leaf in the key-value store (a site operator with write access to
// storage, or a corrupted store), asks the supplier's own code for the disclosure, and has the customer check it.
import { describe, expect, it } from 'vitest';
import { buildLeafDisclosure, checkDisclosureAgainstPin } from '../../src/resolvers/disclosure';
import {
  acceptPartnerHead,
  appendToLog,
  consistencyFor,
  currentHead,
  digestOf,
  leafAt,
  leafHashOf,
} from '../../src/resolvers/log';
import { K } from '../../src/state/keys';
import { getPartner } from '../../src/state/partners';
import { makeSite, pair, type Site } from '../backend/harness';

const SUBJECTS = ['AUD-100', 'AUD-101', 'AUD-102', 'AUD-103', 'AUD-104', 'AUD-105'];

async function log(s: Site, subject: string): Promise<void> {
  await appendToLog(s.deps, {
    type: 'issue.transitioned',
    subject,
    actorHash: digestOf(`actor:${subject}`),
    sourceAt: s.clock.now,
    sourceId: `chg-${subject}`,
    digest: digestOf(`fields:${subject}`),
  });
}

/** Six events logged, then pairing: the customer pins a head that covers all six. */
async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  for (const subject of SUBJECTS) await log(sup, subject);
  const { orgA: orgSup } = await pair(sup, cust);
  const pin = (await getPartner(cust.deps, orgSup))?.pinnedHead;
  expect(pin?.size).toBe(SUBJECTS.length); // the premise of every test below
  return { sup, cust, orgSup, size: SUBJECTS.length };
}

type Stored = { v: 1; leaf: { subject: string; seq: number }; hash: string };

/** Rewrites the stored record of one leaf in place, the way a person with write access to the store would. */
function tamper(site: Site, seq: number, alsoRehash: boolean, rehash: (leaf: unknown) => bigint): void {
  const key = K.leaf(seq);
  const entry = site.store.data.get(key);
  if (entry === undefined) throw new Error(`no stored leaf at ${seq}`);
  const record = JSON.parse(entry.value) as Stored;
  const leaf = { ...record.leaf, subject: 'AUD-ALTERED' };
  const value = JSON.stringify({ ...record, leaf, hash: alsoRehash ? rehash(leaf).toString() : record.hash });
  site.store.data.set(key, { ...entry, value });
}

describe('AT-02: altering one stored leaf makes every proof that covers it fail', () => {
  it('the control: before any change, every leaf of the pinned log is accepted', async () => {
    const { sup, cust, orgSup, size } = await setup();
    for (let seq = 0; seq < size; seq++) {
      const d = await buildLeafDisclosure(sup.deps, seq, size);
      expect(await checkDisclosureAgainstPin(cust.deps, orgSup, d), `leaf ${seq}`).toEqual({ ok: true });
    }
  });

  for (const seq of [0, 3, 5]) {
    it(`leaf ${seq} changed in the store, its hash left alone: the disclosure of that leaf fails, the others still pass`, async () => {
      const { sup, cust, orgSup, size } = await setup();
      tamper(sup, seq, false, () => 0n);
      expect((await leafAt(sup.deps, seq))?.subject).toBe('AUD-ALTERED'); // the change is in the store
      for (let i = 0; i < size; i++) {
        const d = await buildLeafDisclosure(sup.deps, i, size);
        const res = await checkDisclosureAgainstPin(cust.deps, orgSup, d);
        expect(res, `leaf ${i}`).toEqual(i === seq ? { ok: false, reason: 'leaf-not-in-log' } : { ok: true });
      }
    });

    it(`leaf ${seq} changed in the store and its hash recomputed to match: every proof that covers it fails`, async () => {
      const { sup, cust, orgSup, size } = await setup();
      tamper(sup, seq, true, (leaf) => leafHashOf(leaf as Parameters<typeof leafHashOf>[0]));
      // An inclusion path for any leaf contains hashes that cover every other leaf, so none of them reaches the
      // signed root any more: the supplier cannot answer for any leaf of the log it has altered.
      for (let i = 0; i < size; i++) {
        const d = await buildLeafDisclosure(sup.deps, i, size);
        const res = await checkDisclosureAgainstPin(cust.deps, orgSup, d);
        expect(res, `leaf ${i}`).toEqual({ ok: false, reason: 'leaf-not-in-log' });
      }
    });
  }

  it('a newer head built after the alteration is refused by the customer, who keeps the head already pinned', async () => {
    const { sup, cust, orgSup, size } = await setup();
    tamper(sup, 2, true, (leaf) => leafHashOf(leaf as Parameters<typeof leafHashOf>[0]));
    await log(sup, 'AUD-106');
    const newer = await currentHead(sup.deps);
    expect(newer.size).toBe(size + 1);
    // The supplier's own code builds the consistency proof from the altered store.
    const proof = await consistencyFor(sup.deps, size, newer.size);
    const res = await acceptPartnerHead(cust.deps, orgSup, newer, proof);
    expect(res.ok).toBe(false);
    expect((await getPartner(cust.deps, orgSup))?.pinnedHead?.size).toBe(size);
  });
});
