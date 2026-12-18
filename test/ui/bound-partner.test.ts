// SEC-02: the portal answers and meters only the partner the gate bound to the ticket.
import { describe, expect, it } from 'vitest';
import type { GateDecision, InboxItem } from '@veil/core';
import { boundPartner } from '../../static/shared/derive';

const item = (sender: string, decision: GateDecision): InboxItem => ({
  probe: { id: `p-${sender}`, text: '', schemaId: 'har/1', sender, sig: '' },
  decision,
});
const refused = (rule: 'bad-signature' | 'wrong-partner' | 'sealed-dependency'): GateDecision => ({
  kind: 'refuse',
  rule,
  detail: '',
});

describe('boundPartner', () => {
  it('skips probes refused before binding and takes the earliest other sender', () => {
    const items = [
      item('forger', refused('bad-signature')),
      item('late', refused('wrong-partner')),
      item('bound', refused('sealed-dependency')),
      item('late', { kind: 'release', costBits: 0 }),
    ];
    expect(boundPartner(items)).toBe('bound');
  });

  it('is undefined while nothing has bound the ticket', () => {
    expect(boundPartner([])).toBeUndefined();
    expect(boundPartner([item('forger', refused('bad-signature'))])).toBeUndefined();
  });
});
