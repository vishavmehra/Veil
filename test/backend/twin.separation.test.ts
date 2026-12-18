// Against the real backend (p2-synthetic-twin): running questions on a synthetic file leaves the vendor's side, and the
// customer's, exactly as it was. No ledger entry, no answer, no crossing, no stored byte, and nothing sent between sites.
// A twin answer is therefore never a real answer in any list that counts real ones (I-3).
import { describe, expect, it } from 'vitest';
import { runOnTwin } from '../../static/shared/twin';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SECRET_PROBE, SEALED_PROBE, type Site } from './harness';

const dump = (s: Site): string => JSON.stringify([...s.store.data.entries()]);

describe('a run on the synthetic file leaves both sites untouched', () => {
  it('writes nothing, sends nothing, charges nothing and lists no answer', async () => {
    const vendor = makeSite('vendor');
    const customer = makeSite('customer');
    const { orgA: customerOrg } = await pair(customer, vendor);
    // One real question first, so the lists have something real in them to compare with.
    await ask(vendor, customerOrg, PUBLIC_PROBE);

    const before = {
      vendor: dump(vendor),
      customer: dump(customer),
      vendorWrites: vendor.store.writes.length,
      customerWrites: customer.store.writes.length,
      vendorSent: vendor.platform.http.sent.length,
      customerSent: customer.platform.http.sent.length,
      ledger: await call(vendor, 'ledger.get', { partner: customerOrg, scope: SCOPE }),
      answers: await call(vendor, 'answers.list', { scope: SCOPE }),
    };

    const runs = [PUBLIC_PROBE, SECRET_PROBE, SEALED_PROBE, 'not a probe'].flatMap((text) =>
      [1, 2, 3].map((seed) => runOnTwin(text, 'har/1', seed)),
    );
    expect(runs.some((r) => r.kind === 'answer')).toBe(true); // it did run something
    expect(runs.every((r) => r.synthetic)).toBe(true);

    expect(dump(vendor)).toBe(before.vendor);
    expect(dump(customer)).toBe(before.customer);
    expect(vendor.store.writes).toHaveLength(before.vendorWrites);
    expect(customer.store.writes).toHaveLength(before.customerWrites);
    expect(vendor.platform.http.sent).toHaveLength(before.vendorSent);
    expect(customer.platform.http.sent).toHaveLength(before.customerSent);
    expect(await call(vendor, 'ledger.get', { partner: customerOrg, scope: SCOPE })).toEqual(before.ledger);
    expect(await call(vendor, 'answers.list', { scope: SCOPE })).toEqual(before.answers);
  });
});
