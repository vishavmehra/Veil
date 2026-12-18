// P2-3 desk-exports: the agent's conclusion in words for a support-desk file is read with that desk's pack, so a cause is
// named with its own title and fix, and a conclusion read against the wrong pack is not guessed at.
import { describe, expect, it } from 'vitest';
import type { AnswerItem } from '@veil/core';
import freshdeskPack from '../../packs/freshdesk.pack.json';
import servicenowPack from '../../packs/servicenow.pack.json';
import zendeskPack from '../../packs/zendesk.pack.json';
import demoPack from '../../packs/demo.pack.json';
import { diagnosisView, diagnosisViewFor, packFor } from '../../static/shared/diagnosis-view';

const DESKS = [
  { schemaId: 'zendesk-tickets/1', json: zendeskPack },
  { schemaId: 'freshdesk-tickets/1', json: freshdeskPack },
  { schemaId: 'servicenow-incidents/1', json: servicenowPack },
] as const;

const answer = (probeText: string, value: unknown): AnswerItem =>
  ({ probeId: 'x', probeText, value, costBits: 0, answeredAt: 1 }) as unknown as AnswerItem;

describe('packFor', () => {
  it.each<[string, string]>([['har/1', demoPack.id], ...DESKS.map((d): [string, string] => [d.schemaId, d.json.id])])('%s has the pack %s', (schemaId, id) => {
    expect(packFor(schemaId)?.id).toBe(id);
  });

  it.each(['lines/1', 'nothing/9', '', 'constructor', '__proto__'])('%j has none', (schemaId) => {
    expect(packFor(schemaId)).toBeUndefined();
  });
});

describe.each(DESKS)('diagnosisViewFor $schemaId', ({ schemaId, json }) => {
  const cause = json.causes[0];

  it('names the cause with the title, explanation and fix of that desk\'s pack, and cites the answered question', () => {
    const cited = json.probes[0];
    if (cause === undefined || cited === undefined) throw new Error('pack has no cause or probe');
    const raw = JSON.stringify({ kind: 'cause', cause: cause.id, citations: [cited.id] });
    const view = diagnosisViewFor(raw, [answer(cited.text, 12)], schemaId);
    expect(view.kind).toBe('cause');
    expect(view.title).toBe(cause.title);
    expect(view.explain).toBe(cause.explain);
    expect(view.fix).toContain(cause.fix); // the screen puts a heading before the fix
    expect(view.cited).toHaveLength(1);
    expect(view.cited[0]?.answer).not.toBe('');
    expect(view.basis).not.toBe('');
  });

  it('reads a cause of another pack as unreadable instead of inventing words for it', () => {
    const raw = JSON.stringify({ kind: 'cause', cause: 'cz.old-cookie', citations: [] });
    expect(diagnosisViewFor(raw, [], schemaId).kind).toBe('unreadable');
  });

  it('is the same as reading with the pack by hand', () => {
    const raw = JSON.stringify({ kind: 'cause', cause: cause?.id, citations: [] });
    expect(diagnosisViewFor(raw, [], schemaId)).toEqual(diagnosisView(raw, [], packFor(schemaId)));
  });
});

describe('diagnosisViewFor with no pack', () => {
  it('is unreadable, never the demo pack\'s words', () => {
    const raw = JSON.stringify({ kind: 'cause', cause: 'cz.old-cookie', citations: [] });
    expect(diagnosisViewFor(raw, [], 'lines/1').kind).toBe('unreadable');
    expect(diagnosisViewFor(raw, [], 'har/1').kind).toBe('cause');
  });

  it('keeps the old call: with no pack argument the demo pack reads the demo cause', () => {
    const raw = JSON.stringify({ kind: 'cause', cause: 'cz.old-cookie', citations: [] });
    expect(diagnosisView(raw, []).kind).toBe('cause');
  });
});
