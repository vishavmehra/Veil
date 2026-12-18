// P1 single-event disclosure on real hashes and real signatures (roadmap §2.2 item 2, flow §8). The supplier discloses
// one leaf; the customer checks it against the head it pinned; an auditor holding only the supplier's public key checks
// it with no Veil site at all. Nothing here crosses a boundary: these are the building blocks, not the wiring.
import { checkLeafDisclosure } from '@veil/core';
import { hashNode } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { buildLeafDisclosure, checkDisclosureAgainstPin } from '../../src/resolvers/disclosure';
import {
  acceptPartnerHead,
  appendToLog,
  consistencyFor,
  currentHead,
  digestOf,
  headSigOk,
  leafHashOf,
} from '../../src/resolvers/log';
import { siteIdentity } from '../../src/state/identity';
import { getPartner, setFlag } from '../../src/state/partners';
import { call, connect, makeSite, orgOf, pair, type Site } from './harness';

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

/** The supplier has six events logged before pairing, so the customer pins a head that covers all six. */
async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  for (const subject of SUBJECTS) await log(sup, subject);
  const { orgA: orgSup } = await pair(sup, cust);
  const pin = (await getPartner(cust.deps, orgSup))?.pinnedHead;
  expect(pin?.size).toBe(SUBJECTS.length); // the premise of every test below
  return { sup, cust, orgSup, pinSize: SUBJECTS.length };
}

describe('single-event disclosure', () => {
  it('the customer accepts one leaf, proven against the head it pinned, and the disclosure holds no other event', async () => {
    const { sup, cust, orgSup, pinSize } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 2, pinSize);
    expect(d.leaf.subject).toBe('AUD-102');
    expect(await checkDisclosureAgainstPin(cust.deps, orgSup, d)).toEqual({ ok: true });

    const text = JSON.stringify(d);
    for (const other of SUBJECTS.filter((s) => s !== 'AUD-102')) expect(text).not.toContain(other);
  });

  it('every leaf of the pinned log can be disclosed and checked', async () => {
    const { sup, cust, orgSup, pinSize } = await setup();
    for (let seq = 0; seq < pinSize; seq++) {
      const d = await buildLeafDisclosure(sup.deps, seq, pinSize);
      expect(await checkDisclosureAgainstPin(cust.deps, orgSup, d), `leaf ${seq}`).toEqual({ ok: true });
    }
  });

  it('rejects a leaf that was altered on the way, a salt included', async () => {
    const { sup, cust, orgSup, pinSize } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 3, pinSize);
    for (const leaf of [
      { ...d.leaf, subject: 'AUD-999' },
      { ...d.leaf, type: 'approval.added' as const },
      { ...d.leaf, salt: '0'.repeat(32) },
    ]) {
      expect(await checkDisclosureAgainstPin(cust.deps, orgSup, { ...d, leaf })).toEqual({
        ok: false,
        reason: 'leaf-not-in-log',
      });
    }
  });

  it('an auditor holding only the supplier public key checks it with no Veil site; another key fails', async () => {
    const { sup, cust, pinSize } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 4, pinSize);
    const key = (await siteIdentity(sup.deps)).signKeyHex;
    const other = (await siteIdentity(cust.deps)).signKeyHex;
    const deps = (k: string) => ({ leafHash: leafHashOf, hashNode, headTrusted: (h: typeof d.head) => headSigOk(k, h) });
    expect(checkLeafDisclosure(d, deps(key))).toEqual({ ok: true });
    expect(checkLeafDisclosure(d, deps(other))).toEqual({ ok: false, reason: 'untrusted-head' });
    expect(checkLeafDisclosure({ ...d, head: { ...d.head, size: d.head.size + 1 } }, deps(key))).toEqual({
      ok: false,
      reason: 'untrusted-head', // the signature covers the size: a changed head is not the signed head
    });
  });

  it('refuses a disclosure the pin does not cover, then accepts it once the head has moved (a leaf newer than the pin)', async () => {
    const { sup, cust, orgSup, pinSize } = await setup();
    await log(sup, 'AUD-106');
    const now = await currentHead(sup.deps);
    expect(now.size).toBe(pinSize + 1);

    // Proven against the new head, the customer's pin is older: the proof is for another size.
    const against = await buildLeafDisclosure(sup.deps, pinSize);
    expect(await checkDisclosureAgainstPin(cust.deps, orgSup, against)).toEqual({
      ok: false,
      reason: 'inclusion-mismatch',
    });
    // The supplier cannot build a proof for a leaf the pinned head does not contain.
    await expect(buildLeafDisclosure(sup.deps, pinSize, pinSize)).rejects.toThrow('disclosure');

    // After the customer pins the newer head (with its consistency proof) the same disclosure checks out.
    const pinned = await acceptPartnerHead(cust.deps, orgSup, now, await consistencyFor(sup.deps, pinSize, now.size));
    expect(pinned.ok).toBe(true);
    expect(await checkDisclosureAgainstPin(cust.deps, orgSup, against)).toEqual({ ok: true });
  });

  it('refuses without a pin, for an unknown site and for a flagged partner', async () => {
    const { sup, cust, orgSup, pinSize } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 1, pinSize);

    expect(await checkDisclosureAgainstPin(cust.deps, 'org-nobody-0000000000000000', d)).toEqual({
      ok: false,
      reason: 'unknown-partner',
    });

    await setFlag(cust.deps, orgSup, 'root-mismatch');
    expect(await checkDisclosureAgainstPin(cust.deps, orgSup, d)).toEqual({ ok: false, reason: 'flagged' });

    // Invited and joined, not yet confirmed: the customer holds no head of this partner, so there is nothing to check against.
    const a = makeSite('a');
    const b = makeSite('b');
    connect(a, b);
    const invite = await call(a, 'partner.invite', {});
    await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
    expect(await checkDisclosureAgainstPin(b.deps, await orgOf(a), d)).toEqual({ ok: false, reason: 'no-pin' });
  });

  it('cannot build a disclosure of an event that is not in the log', async () => {
    const { sup, pinSize } = await setup();
    for (const seq of [pinSize, 999, -1, 1.5]) {
      await expect(buildLeafDisclosure(sup.deps, seq), String(seq)).rejects.toThrow('disclosure');
    }
    await expect(buildLeafDisclosure(sup.deps, 0, pinSize + 5)).rejects.toThrow('disclosure'); // no head of that size was ever signed
  });
});
