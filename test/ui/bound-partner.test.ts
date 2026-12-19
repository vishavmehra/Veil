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
  it('skips probes refused before binding and takes the bound sender', () => {
    const items = [
      item('forger', refused('bad-signature')),
      item('late', refused('wrong-partner')),
      item('bound', refused('sealed-dependency')),
      item('forger', refused('bad-signature')),
      item('late', refused('wrong-partner')),
    ];
    expect(boundPartner(items)).toBe('bound');
  });

  // Live check 3, N4: the inbox is in arrival order. Only one partner's probes pass the binding until an administrator
  // removes that partner (`partner.remove`); then the next partner's pass, and they are the later ones. The old test case
  // here, a 'late' sender released after 'bound', is exactly that state, so the ticket now answers 'late'.
  it('after a removed partner, follows the partner whose probes pass the binding now', () => {
    const items = [
      item('bound', { kind: 'release', costBits: 0 }),
      item('late', refused('wrong-partner')),
      item('bound', refused('sealed-dependency')),
      item('late', { kind: 'release', costBits: 0 }),
      item('late', refused('wrong-partner')), // not possible in practice; a refusal before binding never counts
    ];
    expect(boundPartner(items)).toBe('late');
  });

  it('is undefined while nothing has bound the ticket', () => {
    expect(boundPartner([])).toBeUndefined();
    expect(boundPartner([item('forger', refused('bad-signature'))])).toBeUndefined();
  });
});
