// P1 single-event disclosure, the sending half (`log.disclose`, D-65): one event goes to a paired partner, charged, through
// the partner's real inbound handler and the real acceptance order. Two paired sites, real Poseidon and Ed25519.
import { COST_DISCLOSURE_BITS, type Leaf } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { appendToLog, digestOf } from '../../src/resolvers/log';
import { K } from '../../src/state/keys';
import { getFlag, getPartner, setFlag } from '../../src/state/partners';
import { OUTBOX_EXPIRY_MS } from '../../src/transport/lifetime';
import { enqueue, flush } from '../../src/transport/outbox';
import { handleInbound } from '../../src/webtrigger/inbound';
import { call, makeSite, pair, SCOPE, type Site } from './harness';

const SUBJECTS = ['AUD-100', 'AUD-101', 'AUD-102', 'AUD-103', 'AUD-104'];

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

async function setup() {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  for (const subject of SUBJECTS) await log(sup, subject);
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  return { sup, cust, orgSup, orgCust };
}

/** The envelope types `from` has posted to `to`, in order. */
const posted = (from: Site, to: Site): string[] =>
  from.platform.http.sent.filter((r) => r.url === to.url).map((r) => (JSON.parse(r.body as string) as { type: string }).type);

const timeline = async (s: Site, partner: string) => (await call(s, 'inspector.timeline', { partner, cursor: null })).items;

describe('log.disclose: an event the partner already holds a head for', () => {
  it('arrives, checks against the partner\'s pin, and shows on both sides (I-3)', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    const before = posted(sup, cust).length;
    expect(await call(sup, 'log.disclose', { partner: orgCust, seq: 2, scope: SCOPE })).toEqual({ ok: true });
    expect(posted(sup, cust).slice(before)).toEqual(['disclosure']); // the head it already holds is not sent again

    const received = (await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      ref: '2',
      costBits: COST_DISCLOSURE_BITS,
      disclosed: { seq: 2, subject: 'AUD-102', sourceId: 'chg-AUD-102', verified: true },
    });
    const sent = (await timeline(sup, orgCust)).filter((c) => c.kind === 'disclosure');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ ref: '2', costBits: COST_DISCLOSURE_BITS, disclosed: { seq: 2, subject: 'AUD-102' } });
    expect(sent[0]?.disclosed?.verified).toBeUndefined(); // the sender does not claim a verdict for the other side
  });

  it('what leaves is that one event: no other subject, digest or actor appears in any body the partner was sent', async () => {
    const { sup, cust, orgCust } = await setup();
    const mark = sup.platform.http.sent.length;
    await call(sup, 'log.disclose', { partner: orgCust, seq: 3, scope: SCOPE });
    const wire = sup.platform.http.sent.slice(mark).filter((r) => r.url === cust.url).map((r) => r.body).join('\n');
    expect(wire).not.toBe('');
    for (const other of SUBJECTS.filter((s) => s !== 'AUD-103')) expect(wire).not.toContain(other);
    const rows = JSON.stringify(await timeline(sup, orgCust));
    for (const other of SUBJECTS.filter((s) => s !== 'AUD-103')) expect(rows).not.toContain(other);
    expect(rows).not.toContain(digestOf('fields:AUD-103'));
    expect(rows).not.toContain(digestOf('actor:AUD-103'));
  });

  it('charges COST_DISCLOSURE_BITS to the ticket and the relationship, the same for any event, before it leaves', async () => {
    const { sup, orgCust } = await setup();
    await call(sup, 'log.disclose', { partner: orgCust, seq: 0, scope: SCOPE });
    await call(sup, 'log.disclose', { partner: orgCust, seq: 4, scope: SCOPE });
    for (const scope of [SCOPE, 'relationship']) {
      const acct = await call(sup, 'ledger.get', { partner: orgCust, scope });
      expect(acct.spentBits, scope).toBe(2 * COST_DISCLOSURE_BITS);
      expect(acct.entries.map((e) => [e.kind, e.ref, e.costBits]), scope).toEqual([
        ['disclosure', '0', COST_DISCLOSURE_BITS],
        ['disclosure', '4', COST_DISCLOSURE_BITS],
      ]);
    }
  });
});

describe('log.disclose: an event newer than the head the partner holds', () => {
  it('sends the newer head first, with its consistency proof, so the partner\'s pin moves before the event is checked', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    await log(sup, 'AUD-105');
    const before = posted(sup, cust).length;
    await call(sup, 'log.disclose', { partner: orgCust, seq: SUBJECTS.length, scope: SCOPE });
    expect(posted(sup, cust).slice(before)).toEqual(['head', 'disclosure']);

    expect((await getPartner(cust.deps, orgSup))?.pinnedHead?.size).toBe(SUBJECTS.length + 1);
    expect((await sup.store.get<{ size: number }>(K.sentHead(orgCust)))?.size).toBe(SUBJECTS.length + 1);
    const [row] = (await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(row?.disclosed).toMatchObject({ seq: SUBJECTS.length, subject: 'AUD-105', verified: true });
    // The head that went along is a crossing too, at no cost (I-3).
    const heads = (await timeline(sup, orgCust)).filter((c) => c.kind === 'head' && c.ref === String(SUBJECTS.length + 1));
    expect(heads).toHaveLength(1);
    expect(heads[0]?.costBits).toBe(0);
  });

  it('does not flag the partner, and an older event still checks after the pin moved', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    await log(sup, 'AUD-105');
    await call(sup, 'log.disclose', { partner: orgCust, seq: SUBJECTS.length, scope: SCOPE });
    await call(sup, 'log.disclose', { partner: orgCust, seq: 1, scope: SCOPE }); // now proved against the newer head it holds
    const rows = (await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(rows.map((c) => c.disclosed?.verified)).toEqual([true, true]);
    expect(await getFlag(cust.deps, orgSup)).toBeUndefined();
  });
});

describe('log.disclose: refusals send nothing and charge nothing', () => {
  async function untouched(sup: Site, orgCust: string, posts: number): Promise<void> {
    expect(sup.platform.http.sent).toHaveLength(posts);
    expect((await call(sup, 'ledger.get', { partner: orgCust, scope: SCOPE })).entries).toHaveLength(0);
    expect((await timeline(sup, orgCust)).filter((c) => c.kind === 'disclosure')).toHaveLength(0);
  }

  it.each([
    ['an event that is not in the log', { seq: 99, scope: SCOPE }, 'disclosure'],
    ['a negative position', { seq: -1, scope: SCOPE }, 'disclosure'],
    ['a fractional position', { seq: 1.5, scope: SCOPE }, 'disclosure'],
    ['the relationship scope, which no ticket owns', { seq: 1, scope: 'relationship' }, 'bad partner or scope'],
    ['a scope that is not a ticket', { seq: 1, scope: 'tickets/1' }, 'bad partner or scope'],
  ])('refuses %s', async (_name, req, message) => {
    const { sup, orgCust } = await setup();
    const posts = sup.platform.http.sent.length;
    await expect(call(sup, 'log.disclose', { partner: orgCust, ...req })).rejects.toThrow(message);
    await untouched(sup, orgCust, posts);
  });

  it('refuses a partner that is not paired, and anyone who is not a Jira administrator', async () => {
    const { sup, orgCust } = await setup();
    const posts = sup.platform.http.sent.length;
    await expect(call(sup, 'log.disclose', { partner: 'a'.repeat(32), seq: 1, scope: SCOPE })).rejects.toThrow('unknown partner');
    await expect(call(sup, 'log.disclose', { partner: 'nope', seq: 1, scope: SCOPE })).rejects.toThrow('bad partner');
    sup.platform.jira.admin = false;
    await expect(call(sup, 'log.disclose', { partner: orgCust, seq: 1, scope: SCOPE })).rejects.toThrow('administrator');
    await untouched(sup, orgCust, posts);
  });

  it('refuses when the ticket budget cannot cover it, and leaves the account as it was (no partial charge)', async () => {
    const { sup, orgCust } = await setup();
    await call(sup, 'ledger.setBudget', { partner: orgCust, scope: SCOPE, budgetBits: COST_DISCLOSURE_BITS - 1 });
    const entries = (await call(sup, 'ledger.get', { partner: orgCust, scope: SCOPE })).entries.length;
    const posts = sup.platform.http.sent.length;
    await expect(call(sup, 'log.disclose', { partner: orgCust, seq: 1, scope: SCOPE })).rejects.toThrow('disclosure: not sent');
    expect(sup.platform.http.sent).toHaveLength(posts);
    expect((await call(sup, 'ledger.get', { partner: orgCust, scope: SCOPE })).entries).toHaveLength(entries);
    expect((await call(sup, 'ledger.get', { partner: orgCust, scope: 'relationship' })).spentBits).toBe(0);
    expect((await timeline(sup, orgCust)).filter((c) => c.kind === 'disclosure')).toHaveLength(0);
  });
});

describe('log.disclose: when the partner cannot be reached', () => {
  it('keeps the charge and the row, and shows later that it did not arrive (D-33, I-3)', async () => {
    const { sup, cust, orgCust } = await setup();
    cust.down.value = true;
    await call(sup, 'log.disclose', { partner: orgCust, seq: 2, scope: SCOPE });
    sup.clock.now += OUTBOX_EXPIRY_MS;
    cust.down.value = false;
    await flush(sup.deps, orgCust);

    const rows = await timeline(sup, orgCust);
    expect(rows.filter((c) => c.kind === 'disclosure')).toHaveLength(1);
    expect(rows.filter((c) => c.kind === 'undelivered').map((c) => c.ref)).toEqual(['2']);
    expect((await call(sup, 'ledger.get', { partner: orgCust, scope: SCOPE })).spentBits).toBe(COST_DISCLOSURE_BITS); // no refund
  });
});

describe('a disclosure goes through the same acceptance order as every other envelope', () => {
  it('a replayed envelope is a duplicate: one row, not two', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    await call(sup, 'log.disclose', { partner: orgCust, seq: 2, scope: SCOPE });
    const raw = [...sup.platform.http.sent].reverse().find((r) => r.url === cust.url && (JSON.parse(r.body as string) as { type: string }).type === 'disclosure');
    expect(raw).toBeDefined();
    expect((await handleInbound(cust.deps, { method: 'POST', body: raw?.body as string })).statusCode).toBe(200);
    expect((await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure')).toHaveLength(1);
  });

  it('a body that is not a leaf with a path is dropped with a reason and writes no row', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    const good = (await call(sup, 'log.export', { seq: 1 })).disclosure;
    const bad = { ...good.leaf, subject: 'x'.repeat(200) } as Leaf;
    await enqueue(sup.deps, orgCust, { type: 'disclosure', leaf: bad, inclusion: good.inclusion });
    await flush(sup.deps, orgCust);
    expect((await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure')).toHaveLength(0);
    expect(cust.logs.some((l) => l.includes('inbound.dropped') && l.includes('bad-body'))).toBe(true);
  });

  it('from a flagged partner it is shown, marked as not verified, never silently accepted', async () => {
    const { sup, cust, orgSup, orgCust } = await setup();
    await setFlag(cust.deps, orgSup, 'root-mismatch');
    await call(sup, 'log.disclose', { partner: orgCust, seq: 2, scope: SCOPE });
    const rows = (await timeline(cust, orgSup)).filter((c) => c.kind === 'disclosure');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.disclosed).toMatchObject({ seq: 2, verified: false, reason: 'flagged' });
  });
});
