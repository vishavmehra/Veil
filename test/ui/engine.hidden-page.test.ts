// Live check 2 (2026-12-18), bug 2: a Public probe that the guided demo answers came back "Withheld" while the customer's
// tab was in the background. A browser throttles or freezes a hidden page, its timers and its worker, so the wall-clock
// bound on one evaluation (EVAL_TIMEOUT_MS) ran out before the evaluation had even run, and the answer was withheld.
// The engine now waits until the page is visible before it evaluates; the bound itself is unchanged.
// Modelled here with fake timers, a stand-in `document` and a worker that does nothing while the page is hidden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decide, EVAL_TIMEOUT_MS, HAR_SCHEMA, TICK_MS } from '@veil/core';
import type { Accounts, InboxItem, LedgerAccount, Probe } from '@veil/core';
import sampleText from '../../demo/trace.sample.har?raw';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';
import type { HostRequest, HostResponse } from '../../static/shared/engine.kernel';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:SUPP-1';
// The probe from the live check (packs/), Public: 0 bits.
const AFTER_REFRESH =
  'from requests where status == 401 and after(kind == "token_refresh", within 2000ms) return count() in buckets [0, 1, 5]';

const probe = (id: string): Probe => ({ id, text: AFTER_REFRESH, schemaId: 'har/1', sender: PARTNER, sig: 'sig' });
const account = (scope: string, budget: number): LedgerAccount => ({ partner: PARTNER, scope, budgetBits: budget, spentBits: 0, entries: [] });
const fresh = (): Accounts => ({ ticket: account(SCOPE, 16), relationship: account('relationship', 64) });
const item = (id: string): InboxItem => ({ probe: probe(id), decision: decide(probe(id), HAR_SCHEMA, fresh(), () => true) });

/** A stand-in for the page's `document`: only what the engine reads. */
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' });
const show = (state: 'visible' | 'hidden'): void => {
  page.visibilityState = state;
  page.dispatchEvent(new Event('visibilitychange'));
};

/** The worker as a hidden page treats it: it runs nothing until the page is shown again. */
function frozenWhileHidden(): (request: HostRequest) => Promise<HostResponse> {
  const host = createRowHost();
  return (request) =>
    page.visibilityState === 'visible'
      ? host(request)
      : new Promise<HostResponse>((resolve) => {
          const on = (): void => {
            if (page.visibilityState !== 'visible') return;
            page.removeEventListener('visibilitychange', on);
            resolve(host(request));
          };
          page.addEventListener('visibilitychange', on);
        });
}

interface Sent {
  name: string;
  request: unknown;
}

function rig() {
  const sent: Sent[] = [];
  const invoke: Invoke = (name, request) => {
    sent.push({ name, request });
    if (name === 'ledger.get') {
      const scope = (request as { scope: string }).scope;
      return Promise.resolve((scope === 'relationship' ? fresh().relationship : fresh().ticket) as never);
    }
    if (name === 'gate.recordAnswer') return Promise.resolve({ ok: true } as never);
    return Promise.reject(new Error(`unexpected resolver ${name}`));
  };
  // The engine's own clock, timer and wait: all the defaults, so the fake timers drive them.
  const engine = createEngine({ invoke, evaluator: evaluatorFromTransport(frozenWhileHidden()), autoTick: false });
  const withheld = (): Sent[] => sent.filter((s) => s.name === 'gate.recordAnswer' && 'withhold' in (s.request as object));
  const answers = (): Sent[] => sent.filter((s) => s.name === 'gate.recordAnswer' && 'value' in (s.request as object));
  return { engine, sent, withheld, answers, open: () => engine.loadFile(Object.assign(new Blob([sampleText]), { name: 't.har' }), 'har/1', {}) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  page.visibilityState = 'visible';
  vi.stubGlobal('document', page);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a probe that arrives while the page is hidden (live check 2, bug 2)', () => {
  it('is not withheld while hidden, and is answered once the page is shown', async () => {
    const { engine, withheld, answers, open } = rig();
    await open();
    show('hidden');
    engine.submit(item('p1'), SCOPE);
    await vi.advanceTimersByTimeAsync(5 * 60_000); // five minutes in the background: far past EVAL_TIMEOUT_MS and TICK_MS
    expect(engine.statusOf('p1')?.status).not.toBe('withheld');
    expect(withheld()).toHaveLength(0);

    show('visible');
    await engine.settled();
    expect(engine.statusOf('p1')).toMatchObject({ status: 'queued', value: 2 }); // the sample has a 401 right after a refresh
    await engine.tick(Date.now() + TICK_MS);
    expect(engine.statusOf('p1')?.status).toBe('released');
    expect(answers()).toHaveLength(1);
    expect(withheld()).toHaveLength(0);
  });

  it('the charge is untouched: the engine sends nothing but the answer (no refund exists to call, I-2)', async () => {
    const { engine, sent, open } = rig();
    await open();
    show('hidden');
    engine.submit(item('p2'), SCOPE);
    await vi.advanceTimersByTimeAsync(60_000);
    show('visible');
    await engine.settled();
    await engine.tick(Date.now() + TICK_MS);
    expect(new Set(sent.map((s) => s.name))).toEqual(new Set(['ledger.get', 'gate.recordAnswer']));
  });
});

describe('the bound on evaluation still holds while the page is visible (D-10, SEC-12)', () => {
  it('an evaluation that does not finish within EVAL_TIMEOUT_MS is withheld, with one notice TICK_MS after it began', async () => {
    const sent: Sent[] = [];
    const invoke: Invoke = (name, request) => {
      sent.push({ name, request });
      if (name === 'ledger.get') {
        const scope = (request as { scope: string }).scope;
        return Promise.resolve((scope === 'relationship' ? fresh().relationship : fresh().ticket) as never);
      }
      return Promise.resolve({ ok: true } as never);
    };
    const host = createRowHost();
    // Loads at once; never answers an evaluation (a worker stuck on a slow probe).
    const stuck = (request: HostRequest): Promise<HostResponse> => (request.kind === 'load' ? host(request) : new Promise<HostResponse>(() => undefined));
    const engine = createEngine({ invoke, evaluator: evaluatorFromTransport(stuck), autoTick: false });
    await engine.loadFile(Object.assign(new Blob([sampleText]), { name: 't.har' }), 'har/1', {});
    const notices = (): Sent[] => sent.filter((s) => s.name === 'gate.recordAnswer' && 'withhold' in (s.request as object));
    engine.submit(item('p3'), SCOPE);

    await vi.advanceTimersByTimeAsync(EVAL_TIMEOUT_MS - 1);
    expect(engine.statusOf('p3')?.status).toBe('evaluating');
    await vi.advanceTimersByTimeAsync(1);
    expect(engine.statusOf('p3')?.status).toBe('withheld');
    await vi.advanceTimersByTimeAsync(TICK_MS - EVAL_TIMEOUT_MS - 1);
    expect(notices()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1); // TICK_MS after the probe began, as for every other end (SEC-12)
    expect(notices()).toHaveLength(1);
  });
});
