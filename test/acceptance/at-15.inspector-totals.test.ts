// AT-15 after the AT-08, AT-12 and AT-14 flows ran on ONE pair of sites: the agent loop, both blocked questions, a Secret
// question and a verified date. Then, on each site, the Inspector's rows are compared with the ledger (I-3): every
// charged or refused ledger entry has a row of the same cost, every priced row has an entry, the totals agree, every
// row is reachable through the pages, and no row carries anything but ids, kinds, costs, rules and bounded facts.
// Reading note for the totals: the data owner's `probe` row and its `answer` row both show the cost of one probe, so a
// total over the rows counts one of the two kinds, not both (the screen shows the ledger's own balance, not a sum).
import { COST_BOUND_BITS, probeSigningText, ulid } from '@veil/core';
import type { Crossing, LedgerAccount } from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { siteIdentity } from '../../src/state/identity';
import { enqueueAndFlush } from '../../src/transport/outbox';
import { DEMO_SECRET_QUESTION, HOSTILE_EMAIL, HOSTILE_TOKEN } from '../../static/shared/demo';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { ask, call, makeSite, pair, SCOPE, type Site } from '../backend/harness';
import { CIRCUIT_ID, DATE_ISSUE, fakeProve, invokeOn, MILESTONE, openDevice, runAgent, seedSupplierPlan } from './support';

const DATE_SCOPE = `ticket:${DATE_ISSUE}`;
// `role` (live-check bug 6): which side wrote a question's row, the enum 'asker' only. A fact about the row, not data.
const ROW_KEYS = new Set(['n', 'at', 'kind', 'ref', 'costBits', 'rule', 'verifiedBound', 'upstream', 'role']);

async function allRows(site: Site, partner: string): Promise<Crossing[]> {
  const rows: Crossing[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: Crossing[]; next: string | null } = await call(site, 'inspector.timeline', { partner, cursor });
    rows.push(...page.items);
    cursor = page.next;
  } while (cursor !== null);
  return rows;
}

async function flows() {
  const owner = makeSite('owner'); // the data owner: answers the vendor's questions, and asks the vendor for a date
  const vendor = makeSite('vendor'); // asks questions, and is the supplier for the date
  const { orgA, orgB } = await pair(owner, vendor);
  const device = await openDevice(owner);

  // AT-14: the agent. Then the Secret question (1 bit).
  const agent = await runAgent(vendor, orgA, device);
  await ask(vendor, orgA, DEMO_SECRET_QUESTION);
  // AT-08: the email lookup (refused), and the token question from software that skips the vendor's check.
  await ask(vendor, orgA, HOSTILE_EMAIL);
  const me = await siteIdentity(vendor.deps);
  const id = ulid(vendor.deps.now(), vendor.deps.rand(10));
  const sig = hex(sign(utf8(probeSigningText({ id, text: HOSTILE_TOKEN, schemaId: 'har/1' })), me.sign.secretKey));
  await enqueueAndFlush(vendor.deps, orgA, { type: 'probe', scope: SCOPE, probe: { id, text: HOSTILE_TOKEN, schemaId: 'har/1', sender: me.org, sig } });
  await device.drain(SCOPE);

  // AT-12: the owner asks the vendor for a date and the vendor proves one.
  seedSupplierPlan(vendor);
  for (const s of [owner, vendor]) s.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(owner, 'schedule.request', { partner: orgB, issueKey: DATE_ISSUE, milestoneRef: MILESTONE });
  expect(await sendVerifiedDate(invokeOn(vendor), fakeProve, orgA, MILESTONE)).toEqual({ kind: 'sent', boundDays: 5 });
  return { owner, vendor, orgA, orgB, agent };
}

const kinds = (a: LedgerAccount): string[] => a.entries.map((e) => e.kind);

describe('AT-15: every crossing is listed with its cost, and the totals equal the ledger', () => {
  let ctx: Awaited<ReturnType<typeof flows>>; // one run of all the flows, read by every test below
  beforeAll(async () => {
    ctx = await flows();
  }, 120_000);

  it('the data owner: ledger entries and rows match one to one, and the balance is the sum of the priced probes', async () => {
    const { owner, orgB } = ctx;
    const rows = await allRows(owner, orgB);
    const ticket = await call(owner, 'ledger.get', { partner: orgB, scope: SCOPE });
    const relationship = await call(owner, 'ledger.get', { partner: orgB, scope: 'relationship' });

    // The questions: every entry has a row of its kind and cost, and a refusal is a row with its rule.
    expect(new Set(kinds(ticket))).toEqual(new Set(['probe', 'refusal']));
    for (const e of ticket.entries) {
      const row = rows.find((r) => r.ref === e.ref && r.kind === e.kind);
      expect(row, `${e.kind} ${e.ref}`).toBeDefined();
      expect(row?.costBits, `${e.kind} ${e.ref}`).toBe(e.costBits);
      if (e.kind === 'refusal') expect(row?.rule).toBeDefined();
    }
    const refusals = rows.filter((r) => r.kind === 'refusal');
    expect(refusals.map((r) => r.rule).sort()).toEqual(['no-output-shape', 'sealed-dependency']);

    // Totals: the ticket balance is the sum of the probe rows' costs, and the relationship account has the same spend.
    const probeRows = rows.filter((r) => r.kind === 'probe');
    expect(probeRows.reduce((n, r) => n + r.costBits, 0)).toBe(ticket.spentBits);
    expect(ticket.spentBits).toBeGreaterThan(0); // the Secret question
    expect(relationship.spentBits).toBe(ticket.spentBits); // the date was charged to the vendor, not to this site
    // The answer rows repeat those costs (one per released probe) and add nothing new.
    expect(rows.filter((r) => r.kind === 'answer').reduce((n, r) => n + r.costBits, 0)).toBe(ticket.spentBits);
    // No priced row without a ledger entry (the date's proof row on this site is a received proof, not a charge).
    for (const r of rows.filter((x) => x.costBits > 0 && x.verifiedBound === undefined)) {
      expect(ticket.entries.some((e) => e.ref === r.ref), `${r.kind} ${r.ref}`).toBe(true);
    }
  });

  it('the supplier: the proof row and the ledger entry for the date match, and the vendor lists the answers it received', async () => {
    const { vendor, orgA } = ctx;
    const rows = await allRows(vendor, orgA);
    const dateAccount = await call(vendor, 'ledger.get', { partner: orgA, scope: DATE_SCOPE });
    expect(dateAccount.entries).toHaveLength(1);
    expect(dateAccount.entries[0]).toMatchObject({ kind: 'bound', costBits: COST_BOUND_BITS });
    const proof = rows.find((r) => r.kind === 'proof');
    expect(proof).toMatchObject({ ref: dateAccount.entries[0]?.ref, costBits: COST_BOUND_BITS });
    expect(proof?.verifiedBound).toBeUndefined(); // the supplier's own row carries no received-date fact
    expect((await call(vendor, 'ledger.get', { partner: orgA, scope: 'relationship' })).spentBits).toBe(COST_BOUND_BITS);

    // What the vendor received: the answers' costs are what the owner charged.
    const owner = rows.filter((r) => r.kind === 'answer').reduce((n, r) => n + r.costBits, 0);
    expect(owner).toBeGreaterThan(0);
    expect(rows.filter((r) => r.kind === 'probe').every((r) => r.costBits === 0)).toBe(true); // the asker's own rows cost nothing
  });

  it('on both sites: rows are numbered without gaps, reachable through the pages, and hold nothing but facts', async () => {
    const { owner, vendor, orgA, orgB } = ctx;
    for (const [site, partner] of [[owner, orgB], [vendor, orgA]] as const) {
      const rows = await allRows(site, partner);
      expect(rows.map((r) => r.n), site.name).toEqual(rows.map((_, i) => i));
      expect(rows.length).toBeGreaterThan(6);
      for (const r of rows) {
        expect(Object.keys(r).every((k) => ROW_KEYS.has(k)), `${site.name} row ${r.n}: ${Object.keys(r).join(',')}`).toBe(true);
        expect(Number.isInteger(r.costBits) && r.costBits >= 0).toBe(true);
        if ('role' in r) expect(r.role, `${site.name} row ${r.n}`).toBe('asker');
        // `ref` is an id (probe, proof) or a head size; `verifiedBound` is a day count, an issue key and a milestone reference.
        expect(r.ref, `${site.name} row ${r.n}`).toMatch(/^[A-Za-z0-9:_-]{1,80}$/);
      }
      expect(new Set(rows.map((r) => r.kind)).size, site.name).toBeGreaterThanOrEqual(4);
      // Kinds seen on the whole: questions, answers, refusals, heads and proofs, in line with design-doc §14.
      for (const kind of ['head', 'probe'] as const) expect(rows.map((r) => r.kind), site.name).toContain(kind);
    }
  });
});
