// SEC-09 / I-3: `partner.confirm` sends a signed head (its size is how many Jira events this site has logged). That
// crossing appears in the Inspector of both sites, is written before the message is sent, and a confirm that never
// arrives is corrected against the same row.
import { describe, expect, it } from 'vitest';
import { OUTBOX_EXPIRY_MS } from '../../src/transport/lifetime';
import { flush } from '../../src/transport/outbox';
import { call, connect, makeSite, orgOf, pair, type Site } from './harness';

const timeline = async (site: Site, partner: string) =>
  (await call(site, 'inspector.timeline', { partner, cursor: null })).items;

/** Invite and join are done; nobody has confirmed yet. */
async function joined() {
  const a = makeSite('a');
  const b = makeSite('b');
  connect(a, b);
  const invite = await call(a, 'partner.invite', {});
  await call(b, 'partner.join', { code: invite.code, inboundUrl: invite.inboundUrl });
  return { a, b, orgB: await orgOf(b) };
}

describe('partner.confirm is a crossing (SEC-09, I-3)', () => {
  it('records the head it sends, with the head size as its reference and no cost, before the message is queued', async () => {
    const { a, orgB } = await joined();
    const mark = a.store.writes.length;
    await call(a, 'partner.confirm', { partner: orgB });
    const head = await call(a, 'log.head', {});

    const keys = a.store.keysSince(mark);
    const crossingAt = keys.findIndex((k) => k.startsWith('crossing:'));
    const outboxAt = keys.findIndex((k) => k.startsWith('outbox:'));
    expect(crossingAt).toBeGreaterThanOrEqual(0);
    expect(crossingAt).toBeLessThan(outboxAt); // save, then send (flow §7.3)

    const heads = (await timeline(a, orgB)).filter((c) => c.kind === 'head');
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatchObject({ ref: String(head.size), costBits: 0 });
  });

  it('the site that receives the confirmed head records it as well', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b); // each confirms, so each sends one head and receives one
    expect((await timeline(a, orgB)).filter((c) => c.kind === 'head')).toHaveLength(2);
    expect((await timeline(b, orgA)).filter((c) => c.kind === 'head')).toHaveLength(2);
  });

  it('a confirm that never arrives is shown as not delivered, against the same reference', async () => {
    const { a, b, orgB } = await joined();
    b.down.value = true;
    await call(a, 'partner.confirm', { partner: orgB });
    a.clock.now += OUTBOX_EXPIRY_MS;
    await flush(a.deps, orgB);

    const rows = await timeline(a, orgB);
    const sent = rows.find((c) => c.kind === 'head');
    const failed = rows.find((c) => c.kind === 'undelivered');
    expect(sent).toBeDefined();
    expect(failed?.ref).toBe(sent?.ref);
  });
});
