// P1 single-event disclosure, the wiring around the builders in disclosure.test.ts (roadmap §2.2 #2, D-65): picking one
// event (`log.events`), the file an auditor checks (`log.export`), and what a site does with a disclosure that arrives
// (`handleDisclosure`, `parseBody`). Real Poseidon and Ed25519, two paired sites, nothing mocked above the platform adapters.
import {
  COST_DISCLOSURE_BITS,
  INSPECTOR_PAGE_SIZE,
  checkLeafDisclosure,
  parseDisclosureFile,
  type Leaf,
} from '@veil/core';
import { hashNode } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { buildLeafDisclosure, handleDisclosure } from '../../src/resolvers/disclosure';
import { appendToLog, digestOf, headSigOk, leafHashOf } from '../../src/resolvers/log';
import { loadCrossings } from '../../src/state/records';
import { setFlag } from '../../src/state/partners';
import { parseBody } from '../../src/transport/body';
import { call, makeSite, pair, type Site } from './harness';

const SUBJECTS = ['AUD-100', 'AUD-101', 'AUD-102', 'AUD-103', 'AUD-104'];

async function log(s: Site, subject: string, type: Leaf['type'] = 'issue.transitioned'): Promise<void> {
  await appendToLog(s.deps, {
    type,
    subject,
    actorHash: digestOf(`actor:${subject}`),
    sourceAt: s.clock.now,
    sourceId: `chg-${subject}`,
    digest: digestOf(`fields:${subject}`),
  });
}

async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  for (const subject of SUBJECTS) await log(sup, subject);
  const { orgA: orgSup } = await pair(sup, cust);
  return { sup, cust, orgSup };
}

describe('log.events (pick one event)', () => {
  it('lists the newest first with five fields each, and never a salt, a digest or a hashed actor', async () => {
    const { sup } = await setup();
    const page = await call(sup, 'log.events', { before: null });
    expect(page.size).toBe(SUBJECTS.length);
    expect(page.next).toBeNull();
    expect(page.items.map((e) => e.subject)).toEqual([...SUBJECTS].reverse());
    expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(['seq', 'sourceAt', 'sourceId', 'subject', 'type']);
    const text = JSON.stringify(page);
    expect(text).not.toContain(digestOf('fields:AUD-100'));
    expect(text).not.toContain(digestOf('actor:AUD-100'));
  });

  it('pages: a page holds at most INSPECTOR_PAGE_SIZE events and `next` leads to the rest', async () => {
    const s = makeSite('big');
    const total = INSPECTOR_PAGE_SIZE + 3;
    for (let i = 0; i < total; i++) await log(s, `BIG-${i}`);
    const first = await call(s, 'log.events', { before: null });
    expect(first.size).toBe(total);
    expect(first.items).toHaveLength(INSPECTOR_PAGE_SIZE);
    expect(first.items[0]?.seq).toBe(total - 1);
    expect(first.next).toBe(3);
    const rest = await call(s, 'log.events', { before: first.next });
    expect(rest.items.map((e) => e.seq)).toEqual([2, 1, 0]);
    expect(rest.next).toBeNull();
  });

  it('is empty for an empty log and clamps a position past the end', async () => {
    const s = makeSite('empty');
    expect(await call(s, 'log.events', { before: null })).toEqual({ size: 0, items: [], next: null });
    await log(s, 'ONE-1');
    expect((await call(s, 'log.events', { before: 999 })).items).toHaveLength(1);
    expect((await call(s, 'log.events', { before: 0 })).items).toHaveLength(0);
  });

  it('refuses a bad position and anyone who is not a Jira administrator', async () => {
    const { sup } = await setup();
    for (const before of [-1, 1.5, Number.NaN]) await expect(call(sup, 'log.events', { before }), String(before)).rejects.toThrow('log:');
    sup.platform.jira.admin = false;
    await expect(call(sup, 'log.events', { before: null })).rejects.toThrow('administrator');
  });
});

describe('log.export (the file an auditor checks)', () => {
  it('holds one event with its salt and nothing of the others, and an auditor with only the file can check it', async () => {
    const { sup } = await setup();
    const out = await call(sup, 'log.export', { seq: 3 });
    expect(out.disclosure.leaf.subject).toBe('AUD-103');
    expect(out.disclosure.leaf.salt).toMatch(/^[0-9a-f]+$/);

    const text = JSON.stringify({ ...out.disclosure, signKey: out.signKey });
    for (const other of SUBJECTS.filter((x) => x !== 'AUD-103')) expect(text).not.toContain(other);

    // The auditor's side: the file text and nothing else.
    const file = parseDisclosureFile(text);
    expect(file).toBeDefined();
    if (file === undefined) return;
    const check = checkLeafDisclosure(file, { leafHash: leafHashOf, hashNode, headTrusted: (h) => headSigOk(file.signKey, h) });
    expect(check).toEqual({ ok: true });
    // The site id on the head is the hash of the key: that is what the auditor compares with one the company gave them.
    expect(file.head.org).toMatch(/^[0-9a-f]{32}$/);
  });

  it('is built from the newest head, so an event logged after pairing can be exported', async () => {
    const { sup } = await setup();
    await log(sup, 'AUD-105');
    const out = await call(sup, 'log.export', { seq: SUBJECTS.length });
    expect(out.disclosure.head.size).toBe(SUBJECTS.length + 1);
    expect(out.disclosure.leaf.subject).toBe('AUD-105');
  });

  it('refuses an event that is not in the log, and anyone who is not a Jira administrator', async () => {
    const { sup } = await setup();
    for (const seq of [SUBJECTS.length, 999, -1, 1.5]) await expect(call(sup, 'log.export', { seq }), String(seq)).rejects.toThrow('disclosure');
    sup.platform.jira.admin = false;
    await expect(call(sup, 'log.export', { seq: 0 })).rejects.toThrow('administrator');
  });
});

describe('parseBody for a disclosure envelope', () => {
  it('reads a leaf and an inclusion proof, drops anything else the sender added, and names no head', async () => {
    const { sup } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 1);
    const body = parseBody('disclosure', { type: 'disclosure', leaf: d.leaf, inclusion: d.inclusion, head: d.head, note: 'x' });
    expect(body).toEqual({ type: 'disclosure', leaf: d.leaf, inclusion: d.inclusion });
  });

  it.each([
    ['a leaf of an unknown type', (l: Leaf) => ({ ...l, type: 'issue.deleted' })],
    ['a subject over 128 characters', (l: Leaf) => ({ ...l, subject: 'x'.repeat(129) })],
    ['a leaf that is not an object', () => 'leaf'],
  ])('refuses %s', async (_name, mutate) => {
    const { sup } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 1);
    expect(parseBody('disclosure', { type: 'disclosure', leaf: mutate(d.leaf), inclusion: d.inclusion })).toBeUndefined();
    expect(parseBody('disclosure', { type: 'disclosure', leaf: d.leaf })).toBeUndefined();
  });
});

describe('handleDisclosure (a disclosure arrived at the customer)', () => {
  it('checks it against the pinned head, and writes one Inspector row holding the event and the verdict (I-3)', async () => {
    const { sup, cust, orgSup } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 2, SUBJECTS.length);
    expect(await handleDisclosure(cust.deps, orgSup, d)).toBe(true);

    const rows = (await loadCrossings(cust.deps, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ref: '2',
      costBits: COST_DISCLOSURE_BITS,
      disclosed: { seq: 2, type: 'issue.transitioned', subject: 'AUD-102', sourceId: 'chg-AUD-102', verified: true },
    });
    // The row names the event, not the salt, the digest or the hashed actor.
    expect(JSON.stringify(rows[0])).not.toContain(d.leaf.salt);
    expect(JSON.stringify(rows[0])).not.toContain(d.leaf.digest);
  });

  it('records a disclosure that does not check out as such, with the reason, and still shows it', async () => {
    const { sup, cust, orgSup } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 2, SUBJECTS.length);
    await handleDisclosure(cust.deps, orgSup, { ...d, leaf: { ...d.leaf, subject: 'AUD-999' } });
    const [row] = (await loadCrossings(cust.deps, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(row?.disclosed).toMatchObject({ subject: 'AUD-999', verified: false, reason: 'leaf-not-in-log' });
  });

  it('says a proof for a head the customer does not hold was made for another size', async () => {
    const { sup, cust, orgSup } = await setup();
    await log(sup, 'AUD-105');
    const newer = await buildLeafDisclosure(sup.deps, 5); // against the newer head: the customer still pins the old one
    await handleDisclosure(cust.deps, orgSup, newer);
    const [row] = (await loadCrossings(cust.deps, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(row?.disclosed).toMatchObject({ verified: false, reason: 'inclusion-mismatch' });
  });

  it('refuses to verify for a flagged partner, and says so', async () => {
    const { sup, cust, orgSup } = await setup();
    const d = await buildLeafDisclosure(sup.deps, 0, SUBJECTS.length);
    await setFlag(cust.deps, orgSup, 'root-mismatch');
    await handleDisclosure(cust.deps, orgSup, d);
    const [row] = (await loadCrossings(cust.deps, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(row?.disclosed).toMatchObject({ verified: false, reason: 'flagged' });
  });

  it('logs the position and the verdict, never a field of the event', async () => {
    const { sup, cust, orgSup } = await setup();
    await handleDisclosure(cust.deps, orgSup, await buildLeafDisclosure(sup.deps, 4, SUBJECTS.length));
    const lines = cust.logs.filter((l) => l.includes('disclosure.received'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"seq":4');
    expect(lines.join('\n')).not.toContain('AUD-104');
  });
});
