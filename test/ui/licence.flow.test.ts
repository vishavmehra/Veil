// P2 Marketplace billing, the supplier flow. The plan (docs/plans/p2-marketplace-billing.md §3) says the backend wins when it
// disagrees with the browser's reading of the licence, and that the browser then shows the same notice. The ask card does
// that; this pins the send flow too: a licence refusal from any step is "locked", not the generic "failed", and any other
// error, or a refusal about another feature, stays "failed" so a real fault is never dressed up as a paywall.
import { describe, expect, it, vi } from 'vitest';
import type { Invoke } from '../../static/shared/bridge';
import type { ProveFn } from '../../static/shared/prover';
import { flowResultText } from '../../static/shared/demo-supplier';
import { COPY } from '../../static/shared/copy';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const never: ProveFn = () => Promise.reject(new Error('the prover must not run'));

const refusing = (message: string): { invoke: Invoke; calls: string[] } => {
  const calls: string[] = [];
  const invoke: Invoke = (name) => {
    calls.push(name);
    return Promise.reject(new Error(message));
  };
  return { invoke, calls };
};

describe('sendVerifiedDate: a licence refusal from the backend', () => {
  it('is "locked", and the flow stops at the first refused step', async () => {
    const { invoke, calls } = refusing('licence-required: commitments');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await sendVerifiedDate(invoke, never, PARTNER, 'FIX-3')).toEqual({ kind: 'locked' });
    expect(calls).toEqual(['schedule.snapshot']);
  });

  it('is "locked" when the platform wraps the message, as an invoke rejection can', async () => {
    const { invoke } = refusing('Error: licence-required: commitments (resolver failed)');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await sendVerifiedDate(invoke, never, PARTNER, 'FIX-3')).toEqual({ kind: 'locked' });
  });

  it('is "failed", not "locked", for any other error or for a refusal about another feature', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const message of ['scope: this panel is open on a different ticket', 'licence-required: agentModel', 'boom']) {
      const { invoke } = refusing(message);
      expect(await sendVerifiedDate(invoke, never, PARTNER, 'FIX-3'), message).toEqual({ kind: 'failed' });
    }
  });
});

describe('flowResultText for a locked flow', () => {
  it('says the plain paid-plan sentence and nothing about the licence', () => {
    expect(flowResultText({ kind: 'locked' })).toBe(COPY['tx.plan.needed']);
  });
});
