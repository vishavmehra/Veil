// Accessibility logic (task a11y-qa): the tab keys, "what is new since the screen loaded", and the sentences a screen
// reader hears when an answer, a refusal or a question arrives. Pure functions, driven with the shipped pack and the
// gate's own checker, the way the demo drives them. Nothing spoken may carry more than the screen already shows (I-1, I-6).
import { describe, expect, it } from 'vitest';
import type { AnswerItem, Crossing, InboxItem } from '@veil/core';
import packJson from '../../packs/demo.pack.json';
import {
  answerAnnouncement,
  draftAnnouncement,
  draftHeadline,
  freshIds,
  inboxAnnouncement,
  nextTabIndex,
  noticeAnnouncement,
} from '../../static/shared/a11y';
import { COPY, t } from '../../static/shared/copy';
import { HOSTILE_EMAIL, HOSTILE_TOKEN } from '../../static/shared/demo';
import { derive, deriveAuto } from '../../static/shared/derive';

const textOf = (id: string): string => packJson.probes.find((p) => p.id === id)?.text ?? '';
const COUNT_5XX = textOf('pb.count-5xx');

describe('nextTabIndex', () => {
  it('moves one step with the arrows and wraps at both ends', () => {
    expect(nextTabIndex(6, 0, 'ArrowRight')).toBe(1);
    expect(nextTabIndex(6, 5, 'ArrowRight')).toBe(0);
    expect(nextTabIndex(6, 3, 'ArrowLeft')).toBe(2);
    expect(nextTabIndex(6, 0, 'ArrowLeft')).toBe(5);
  });

  it('jumps to the ends with Home and End', () => {
    expect(nextTabIndex(6, 3, 'Home')).toBe(0);
    expect(nextTabIndex(6, 3, 'End')).toBe(5);
  });

  it('leaves every other key alone, so Tab still leaves the list', () => {
    for (const key of ['Tab', 'Enter', ' ', 'ArrowDown', 'ArrowUp', 'a', 'Escape']) expect(nextTabIndex(6, 2, key), key).toBeUndefined();
  });

  it('has nowhere to go with no tabs', () => {
    expect(nextTabIndex(0, 0, 'ArrowRight')).toBeUndefined();
  });
});

describe('freshIds', () => {
  it('treats the first list as already known: opening on twenty old answers says nothing', () => {
    const first = freshIds(undefined, ['a', 'b', 'c']);
    expect(first.fresh).toEqual([]);
    expect([...first.seen]).toEqual(['a', 'b', 'c']);
  });

  it('reports only what arrived since, once', () => {
    const first = freshIds(undefined, ['a', 'b']);
    const second = freshIds(first.seen, ['a', 'b', 'c', 'd']);
    expect(second.fresh).toEqual(['c', 'd']);
    expect(freshIds(second.seen, ['a', 'b', 'c', 'd']).fresh).toEqual([]);
  });

  it('does not forget an id that drops out of a later list', () => {
    const first = freshIds(undefined, ['a', 'b']);
    const second = freshIds(first.seen, ['a']);
    expect(freshIds(second.seen, ['a', 'b']).fresh).toEqual([]);
  });

  it('does not change the set it was given', () => {
    const seen = new Set(['a']);
    freshIds(seen, ['a', 'b']);
    expect([...seen]).toEqual(['a']);
  });
});

describe('answerAnnouncement', () => {
  const answer = (value: AnswerItem['value'], costBits: number): AnswerItem => ({ probeId: 'p1', probeText: COUNT_5XX, value, costBits, tick: 1 });

  it('says the answer in words, then its cost', () => {
    const said = answerAnnouncement(answer(0, 0));
    expect(said.startsWith('Answer received: ')).toBe(true);
    expect(said.endsWith(`${t('tx.cost.free')}.`)).toBe(true);
  });

  it('names a charge in bits', () => {
    expect(answerAnnouncement(answer(1, 3))).toContain('3 bits');
    expect(answerAnnouncement(answer(1, 1))).toContain('1 bit');
  });

  it('never prints raw JSON for a question that does not read', () => {
    const odd: AnswerItem = { probeId: 'x', probeText: 'not a question', value: [1, 0], costBits: 0, tick: 0 };
    expect(answerAnnouncement(odd)).not.toMatch(/[[\]{}]/);
  });
});

describe('noticeAnnouncement', () => {
  const probe = { id: 'q1', text: HOSTILE_EMAIL };
  const notice = (over: Partial<Crossing>): Crossing => ({ n: 4, at: '2026-12-18T09:00:00Z', kind: 'refusal', ref: 'q1', costBits: 0, ...over });

  it("says refused, then the rule's fixed words", () => {
    const said = noticeAnnouncement(probe, notice({ rule: 'sealed-dependency' }));
    expect(said).toBe(`${t('tx.status.refused')}. ${COPY['rf.sealed-dependency']}`);
  });

  it('says the question was withheld when the text itself is fine', () => {
    expect(noticeAnnouncement({ id: 'q1', text: COUNT_5XX }, notice({}))).toBe(t('tx.status.withheld'));
  });

  it('is silent for a row about another question, or one that is not a refusal', () => {
    expect(noticeAnnouncement(probe, notice({ ref: 'other' }))).toBeUndefined();
    expect(noticeAnnouncement(probe, notice({ kind: 'answer' }))).toBeUndefined();
  });

  it('never repeats the question text', () => {
    expect(noticeAnnouncement(probe, notice({ rule: 'sealed-dependency' })) ?? '').not.toContain('ana@harbor.example');
  });
});

describe('inboxAnnouncement', () => {
  const release = (costBits: number): InboxItem => ({
    probe: { id: 'q1', text: COUNT_5XX, schemaId: 'har/1', sender: 'org-vendor-0123456789', sig: 's' },
    decision: { kind: 'release', costBits },
  });

  it('says who asked and what it would cost', () => {
    expect(inboxAnnouncement(release(0))).toContain(t('tx.cost.free'));
    expect(inboxAnnouncement(release(2))).toContain('2 bits');
    expect(inboxAnnouncement(release(2))).toContain('org-vend…');
  });

  it('says a refusal as refused, with its fixed words and not the question', () => {
    const refused: InboxItem = {
      probe: { id: 'q2', text: HOSTILE_TOKEN, schemaId: 'har/1', sender: 'org-vendor-0123456789', sig: 's' },
      decision: { kind: 'refuse', rule: 'sealed-dependency', detail: 'header("authorization") is Sealed' },
    };
    const said = inboxAnnouncement(refused);
    expect(said).toContain(t('tx.status.refused'));
    expect(said).toContain(COPY['rf.sealed-dependency']);
    expect(said).not.toContain('authorization');
  });
});

describe('draftHeadline', () => {
  it('says released only when the gate would release the question', () => {
    expect(draftHeadline(derive(COUNT_5XX, 'har/1'))).toBe('tx.panel.draft.ok');
  });

  it('says refused for a question that types but depends on a Sealed field (live check 2026-12-19)', () => {
    const draft = deriveAuto(HOSTILE_EMAIL);
    // The case the panel got wrong: the question types, and the gate still refuses it.
    expect(draft.ok).toBe(true);
    if (draft.ok) expect(draft.decision.kind).toBe('refuse');
    expect(draftHeadline(draft)).toBe('tx.panel.draft.refused');
  });

  it('says refused for a question that does not type', () => {
    expect(draftHeadline(deriveAuto('this is not a question'))).toBe('tx.panel.draft.refused');
  });
});

describe('draftAnnouncement', () => {
  it('is empty with nothing written', () => {
    expect(draftAnnouncement(undefined)).toBe('');
  });

  it('says a question would be released, with its cost', () => {
    const said = draftAnnouncement(derive(COUNT_5XX, 'har/1'));
    expect(said).toContain(t('tx.panel.draft.ok'));
    expect(said).toContain(t('tx.panel.draft.cost'));
  });

  it('says a question would be refused, with the rule in words', () => {
    const refused = draftAnnouncement(deriveAuto(HOSTILE_EMAIL));
    expect(refused).toContain(t('tx.panel.draft.refused'));
    expect(refused).toContain(COPY['rf.sealed-dependency']);
    expect(draftAnnouncement(deriveAuto('this is not a question'))).toContain(COPY['rf.parse-error']);
  });
});
