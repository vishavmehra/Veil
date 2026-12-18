// The data owner's list rows once the list keeps settled questions (live-check bug 9): an answered question reads
// "Answer sent", a withheld or expired one "Withheld", and neither is answered again on the owner's standing consent.
// The portal panel and the Agent Gate tab both draw their rows and answer their questions through these two.
import { describe, expect, it } from 'vitest';
import type { GateDecision, InboxItem } from '@veil/core';
import { inboxStatus, isDue } from '../../static/shared/derive';

const PARTNER = 'partner-org';
const item = (decision: GateDecision, settled?: InboxItem['settled'], sender = PARTNER): InboxItem => ({
  probe: { id: 'p1', text: 'from requests return count() in buckets [0, 1]', schemaId: 'har/1', sender, sig: '' },
  decision,
  ...(settled === undefined ? {} : { settled }),
});
const RELEASE: GateDecision = { kind: 'release', costBits: 1 };
const REFUSE: GateDecision = { kind: 'refuse', rule: 'sealed-dependency', detail: '' };

describe('inboxStatus', () => {
  it('a question still waiting is pending, a refused one refused', () => {
    expect(inboxStatus(item(RELEASE))).toBe('pending');
    expect(inboxStatus(item(REFUSE))).toBe('refused');
  });

  it('an answered question reads as sent, a withheld or expired one as withheld', () => {
    expect(inboxStatus(item(RELEASE, 'answered'))).toBe('released');
    expect(inboxStatus(item(RELEASE, 'withheld'))).toBe('withheld');
    expect(inboxStatus(item(RELEASE, 'expired'))).toBe('withheld');
  });
});

describe('isDue: what the standing consent answers', () => {
  it('a released question from the ticket\'s partner that is still waiting', () => {
    expect(isDue(item(RELEASE), PARTNER)).toBe(true);
  });

  it('never a settled one, a refused one, or one from another sender (SEC-02)', () => {
    expect(isDue(item(RELEASE, 'answered'), PARTNER)).toBe(false);
    expect(isDue(item(RELEASE, 'withheld'), PARTNER)).toBe(false);
    expect(isDue(item(REFUSE), PARTNER)).toBe(false);
    expect(isDue(item(RELEASE, undefined, 'someone-else'), PARTNER)).toBe(false);
    expect(isDue(item(RELEASE), undefined)).toBe(false);
  });
});
