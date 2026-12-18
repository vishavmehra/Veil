// AT-06 across two fake sites with the real browser engine answering: declassifying probes are sent until the ticket
// budget is reached; the next one is refused `budget-exceeded` and the refusal is listed; a Public probe is still
// released; the balance is the sum of the costs the gate priced. Then the same for the second account, the
// relationship budget, which can stop a probe on a ticket that still has room (P-3).
import { COST_EXISTS_BITS, COST_SAME_BITS, DEFAULT_TICKET_BUDGET_BITS } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE } from '../backend/harness';
import { openDevice } from './support';

const where = (cond: string, ret: string): string => `from requests where ${cond} return ${ret}`;
const EXISTS = where('req_body == "x"', 'exists() as bool'); // Secret filter, `exists`: 1 bit
const COUNT4 = where('req_body == "x"', 'count() in buckets [0, 1, 5, 20]'); // 4 buckets: 2 bits
const COUNT8 = where('req_body == "y"', 'count() in buckets [0, 1, 2, 5, 10, 20, 50, 100]'); // 8 buckets: 3 bits

/** (text, bits the gate must charge). They add up to exactly the default ticket budget of 16. */
const SPEND: readonly [string, number][] = [
  [EXISTS, COST_EXISTS_BITS],
  [SECRET_PROBE, COST_SAME_BITS],
  [COUNT4, 2],
  [COUNT8, 3],
  [COUNT8, 3],
  [COUNT8, 3],
  [COUNT4, 2],
  [EXISTS, COST_EXISTS_BITS],
];

async function setup() {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA, orgB } = await pair(owner, vendor);
  const device = await openDevice(owner);
  const account = (scope: string) => call(owner, 'ledger.get', { partner: orgB, scope });
  const timeline = async (probeId: string) =>
    (await call(owner, 'inspector.timeline', { partner: orgB, cursor: null })).items.filter((c) => c.ref === probeId);
  return { owner, vendor, orgA, orgB, device, account, timeline };
}

describe('AT-06: the budget stops declassifying probes and nothing else', () => {
  it('the spend list is exactly the default ticket budget', () => {
    expect(SPEND.reduce((n, [, bits]) => n + bits, 0)).toBe(DEFAULT_TICKET_BUDGET_BITS);
  });

  it('charges each probe its priced cost, refuses the next at the budget, still releases a Public probe', async () => {
    const { owner, vendor, orgA, device, account, timeline } = await setup();
    let running = 0;
    for (const [text, bits] of SPEND) {
      const id = await ask(vendor, orgA, text);
      await device.drain(SCOPE);
      running += bits;
      expect(device.engine.statusOf(id)?.status, text).toBe('released');
      const acc = await account(SCOPE);
      expect(acc.spentBits).toBe(running); // the balance is the sum of the costs so far
      expect(acc.entries.at(-1)).toMatchObject({ kind: 'probe', ref: id, costBits: bits, spentAfter: running });
    }
    expect((await account(SCOPE)).spentBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
    expect((await account('relationship')).spentBits).toBe(DEFAULT_TICKET_BUDGET_BITS);

    // The next declassifying probe, even the cheapest one: refused, charged nothing, and listed with its rule.
    const refused = await ask(vendor, orgA, EXISTS);
    await device.drain(SCOPE);
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.find((i) => i.probe.id === refused)?.decision).toMatchObject({ kind: 'refuse', rule: 'budget-exceeded' });
    expect(device.engine.statusOf(refused)?.status).toBe('refused');
    expect((await account(SCOPE)).spentBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
    expect((await timeline(refused)).map((c) => `${c.kind}:${c.rule ?? ''}:${c.costBits}`)).toEqual([
      'refusal:budget-exceeded:0',
    ]);
    expect((await call(vendor, 'answers.list', { scope: SCOPE })).map((a) => a.probeId)).not.toContain(refused);

    // A Public probe costs nothing, so the exhausted budget does not touch it.
    const open = await ask(vendor, orgA, PUBLIC_PROBE);
    await device.drain(SCOPE);
    expect(device.engine.statusOf(open)?.status).toBe('released');
    const after = await account(SCOPE);
    expect(after.spentBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
    expect(after.entries.at(-1)).toMatchObject({ kind: 'probe', ref: open, costBits: 0 });
    const answers = await call(vendor, 'answers.list', { scope: SCOPE });
    expect(answers.find((a) => a.probeId === open)?.costBits).toBe(0);

    // The balance is the sum of every priced entry, nothing more.
    const total = after.entries.filter((e) => e.kind === 'probe').reduce((n, e) => n + e.costBits, 0);
    expect(total).toBe(after.spentBits);
  });

  it('a ticket the vendor has not touched is not affected by another ticket reaching its budget', async () => {
    const { vendor, orgA, device, account } = await setup();
    for (const [text] of SPEND) await ask(vendor, orgA, text);
    await device.drain(SCOPE);
    expect((await account(SCOPE)).spentBits).toBe(DEFAULT_TICKET_BUDGET_BITS);
    const other = 'ticket:ACME-99';
    const id = await ask(vendor, orgA, EXISTS, other);
    await device.drain(other);
    expect(device.engine.statusOf(id)?.status).toBe('released');
    expect((await account(other)).spentBits).toBe(COST_EXISTS_BITS);
  });

  it('the relationship budget stops a probe on a ticket that still has room, and Public still passes', async () => {
    const { owner, vendor, orgA, orgB, device, account, timeline } = await setup();
    await call(owner, 'ledger.setBudget', { partner: orgB, scope: 'relationship', budgetBits: 3 });
    for (const text of [COUNT8]) {
      await ask(vendor, orgA, text); // 3 bits: the whole relationship budget
      await device.drain(SCOPE);
    }
    expect((await account('relationship')).spentBits).toBe(3);
    expect((await account(SCOPE)).spentBits).toBe(3); // the ticket has 13 bits left

    const refused = await ask(vendor, orgA, EXISTS);
    await device.drain(SCOPE);
    expect((await timeline(refused)).map((c) => `${c.kind}:${c.rule ?? ''}`)).toEqual(['refusal:budget-exceeded']);
    expect((await account(SCOPE)).spentBits).toBe(3);

    const open = await ask(vendor, orgA, PUBLIC_PROBE);
    await device.drain(SCOPE);
    expect(device.engine.statusOf(open)?.status).toBe('released');
  });
});
