// Who wrote a question's rows (live-check bug 6, D-51 "Revisit"). Seen live on veil-partner: the asking site's Inspector
// called its own questions "Question received" and the answers it got "Answer sent", because a row did not say which side
// wrote it. The asking side now marks its own rows `role: 'asker'`; the data owner's rows stay as they were. Two real sites,
// through the real inbound handlers.
import { describe, expect, it } from 'vitest';
import type { Crossing } from '@veil/core';
import { HOSTILE_EMAIL } from '../../static/shared/demo';
import { ask, call, makeSite, pair, SECRET_PROBE, type Site } from './harness';

const HASH = 'a'.repeat(64);

async function rows(site: Site, partner: string): Promise<Crossing[]> {
  return (await call(site, 'inspector.timeline', { partner, cursor: null })).items;
}

describe('the rows of one question, on each site', () => {
  it('the asker marks the question it sent, the answer it got and the refusal it was told of; the owner marks nothing', async () => {
    const owner = makeSite('owner');
    const asker = makeSite('asker');
    const { orgA: ownerOrg, orgB: askerOrg } = await pair(owner, asker);

    const answered = await ask(asker, ownerOrg, SECRET_PROBE);
    expect(await call(owner, 'gate.recordAnswer', { probeId: answered, value: false, tick: 0, fileHash: HASH })).toEqual({ ok: true });
    const refused = await ask(asker, ownerOrg, HOSTILE_EMAIL);

    const mine = (await rows(asker, ownerOrg)).filter((c) => c.ref === answered || c.ref === refused);
    expect(mine.map((c) => [c.kind, c.ref, c.role])).toEqual([
      ['probe', answered, 'asker'],
      ['answer', answered, 'asker'],
      ['probe', refused, 'asker'],
      ['refusal', refused, 'asker'],
    ]);
    // The costs stay as recorded: the question row was written before the owner priced it; the answer carries the charge.
    expect(mine.map((c) => c.costBits)).toEqual([0, 1, 0, 0]);

    const theirs = (await rows(owner, askerOrg)).filter((c) => c.ref === answered || c.ref === refused);
    expect(theirs.map((c) => c.kind)).toEqual(['probe', 'answer', 'refusal']);
    expect(theirs.every((c) => c.role === undefined)).toBe(true);
  });
});
