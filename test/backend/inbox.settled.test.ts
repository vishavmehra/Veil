// The data owner's list of questions after they are answered (live-check bug 9). Seen live on veil-dev: the customer panel
// said "No questions yet." after it had answered three, because `probe.inbox` lists only the questions still waiting
// (D-38) and an answered one leaves it. With `settled: true` the same call also returns the answered, withheld and expired
// questions, each marked with what became of it; without it the list is what it always was.
import { describe, expect, it } from 'vitest';
import { ask, call, makeSite, pair, PUBLIC_PROBE, SCOPE, SEALED_PROBE, SECRET_PROBE } from './harness';

const HASH = 'a'.repeat(64);

async function fourQuestions() {
  const owner = makeSite('owner');
  const asker = makeSite('asker');
  const { orgA } = await pair(owner, asker);
  const answered = await ask(asker, orgA, SECRET_PROBE);
  const withheld = await ask(asker, orgA, PUBLIC_PROBE);
  const refused = await ask(asker, orgA, SEALED_PROBE);
  const waiting = await ask(asker, orgA, PUBLIC_PROBE);
  expect(await call(owner, 'gate.recordAnswer', { probeId: answered, value: true, tick: 0, fileHash: HASH })).toEqual({ ok: true });
  expect(await call(owner, 'gate.recordAnswer', { probeId: withheld, withhold: true })).toEqual({ ok: true });
  return { owner, answered, withheld, refused, waiting };
}

describe('probe.inbox', () => {
  it('lists only the questions still waiting or refused by default, as before', async () => {
    const { owner, refused, waiting } = await fourQuestions();
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.probe.id).sort()).toEqual([refused, waiting].sort());
    expect(inbox.every((i) => i.settled === undefined)).toBe(true);
  });

  it('with settled: true, also lists the answered and withheld ones, each marked', async () => {
    const { owner, answered, withheld, refused, waiting } = await fourQuestions();
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE, settled: true });
    const byId = new Map(inbox.map((i) => [i.probe.id, i]));
    expect(inbox).toHaveLength(4);
    expect([answered, withheld, refused, waiting].map((id) => byId.get(id)?.settled)).toEqual(['answered', 'withheld', undefined, undefined]);
    // The decision is the gate's, unchanged: the answered one was released for its cost, the refused one keeps its rule.
    expect(byId.get(answered)?.decision).toEqual({ kind: 'release', costBits: 1 });
    expect(byId.get(refused)?.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
  });
});
