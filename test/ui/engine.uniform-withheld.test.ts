// SEC-12: an evaluation that times out used to withhold silently, so for a Public probe (0 bits) the presence or
// absence of an answer, and when, depended on the data. Now every charged probe that does not release gets the same
// notice (`gate.recordAnswer` with `withhold: true`), sent exactly TICK_MS after the local event that ended it,
// whatever the reason: a timeout, a failed or lying evaluator, a decision that does not repeat, no file, or a decline.
import { describe, expect, it } from 'vitest';
import { decide, EVAL_TIMEOUT_MS, HAR_SCHEMA, TICK_MS } from '@veil/core';
import type { Accounts, AnswerValue, InboxItem, LedgerAccount, Probe, TypedProbe } from '@veil/core';
import sampleText from '../../demo/trace.sample.har?raw';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, EngineError, evaluatorFromTransport } from '../../static/shared/engine';
import type { RowEvaluator } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:ACME-12';
const COUNT_401 = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';
const COOKIE_SAME = 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool';

const probe = (id: string, text: string): Probe => ({ id, text, schemaId: 'har/1', sender: PARTNER, sig: 'sig' });
const account = (scope: string, budget: number): LedgerAccount => ({
  partner: PARTNER,
  scope,
  budgetBits: budget,
  spentBits: 0,
  entries: [],
});
const fresh = (): Accounts => ({ ticket: account(SCOPE, 16), relationship: account('relationship', 64) });
const item = (p: Probe): InboxItem => ({ probe: p, decision: decide(p, HAR_SCHEMA, fresh(), () => true) });

interface Sent {
  name: string;
  request: unknown;
  at: number;
}

/** A clock the test owns: `wait` advances it, and so does a slow evaluator. */
function rig(opts: { evaluate?: (clock: { now: number }) => Promise<AnswerValue>; rejectAnswers?: boolean } = {}) {
  const clock = { now: 1_000 };
  const sent: Sent[] = [];
  const invoke: Invoke = (name, request) => {
    sent.push({ name, request, at: clock.now });
    if (name === 'ledger.get') {
      const scope = (request as { scope: string }).scope;
      return Promise.resolve((scope === 'relationship' ? fresh().relationship : fresh().ticket) as never);
    }
    if (name === 'gate.recordAnswer') {
      if (opts.rejectAnswers === true && !('withhold' in (request as object))) return Promise.reject(new Error('down'));
      return Promise.resolve({ ok: true } as never);
    }
    return Promise.reject(new Error(`unexpected resolver ${name}`));
  };
  const real = evaluatorFromTransport(createRowHost());
  const evaluator: RowEvaluator = {
    load: (file, schemaId, overrides) => real.load(file, schemaId, overrides),
    evaluate: (typed: TypedProbe, schemaId, overrides, timeoutMs) =>
      opts.evaluate === undefined ? real.evaluate(typed, schemaId, overrides, timeoutMs) : opts.evaluate(clock),
  };
  const engine = createEngine({
    invoke,
    evaluator,
    autoTick: false,
    now: () => clock.now,
    wait: (ms) => {
      clock.now += ms;
      return Promise.resolve();
    },
  });
  return { engine, clock, sent, open: () => engine.loadFile(Object.assign(new Blob([sampleText]), { name: 't.har' }), 'har/1', {}) };
}

const notices = (sent: Sent[]): Sent[] =>
  sent.filter((s) => s.name === 'gate.recordAnswer' && 'withhold' in (s.request as object));
const answers = (sent: Sent[]): Sent[] =>
  sent.filter((s) => s.name === 'gate.recordAnswer' && !('withhold' in (s.request as object)));

describe('every charged probe that is not released gets one withheld notice, TICK_MS after it began (SEC-12)', () => {
  const reasons: [string, Parameters<typeof rig>[0], string][] = [
    ['the evaluation times out', { evaluate: (c) => ((c.now += EVAL_TIMEOUT_MS), Promise.reject(new EngineError('timeout'))) }, COUNT_401],
    ['the evaluator fails at once', { evaluate: (c) => ((c.now += 10), Promise.reject(new EngineError('eval-failed'))) }, COUNT_401],
    ['the evaluator returns a value outside the shape', { evaluate: (c) => ((c.now += 300), Promise.resolve(99)) }, COUNT_401],
  ];

  it.each(reasons)('%s', async (_name, opts, text) => {
    const { engine, clock, sent, open } = rig(opts);
    await open();
    const began = clock.now;
    engine.submit(item(probe('p1', text)), SCOPE);
    await engine.settled();
    expect(engine.statusOf('p1')?.status).toBe('withheld');
    expect(answers(sent)).toHaveLength(0);
    expect(notices(sent)).toHaveLength(1);
    expect(notices(sent)[0]?.request).toStrictEqual({ probeId: 'p1', withhold: true });
    expect(notices(sent)[0]?.at).toBe(began + TICK_MS); // the same moment, whether it failed fast or ran out of time
  });

  it('a decision that does not repeat on this device', async () => {
    const { engine, clock, sent, open } = rig();
    await open();
    const began = clock.now;
    // The backend claims the cookie probe is free; typed here it costs one bit.
    engine.submit({ probe: probe('p2', COOKIE_SAME), decision: { kind: 'release', costBits: 0 } }, SCOPE);
    await engine.settled();
    expect(notices(sent)).toHaveLength(1);
    expect(notices(sent)[0]?.at).toBe(began + TICK_MS);
  });

  it('no file open yet', async () => {
    const { engine, clock, sent } = rig();
    const began = clock.now;
    engine.submit(item(probe('p3', COUNT_401)), SCOPE);
    await engine.settled();
    expect(engine.statusOf('p3')?.status).toBe('withheld');
    expect(notices(sent)).toHaveLength(1);
    expect(notices(sent)[0]?.at).toBe(began + TICK_MS);
  });

  it('the owner declines: the same notice, the same delay after the click', async () => {
    const { engine, clock, sent } = rig();
    clock.now += 12_345; // a person takes however long they take; the delay counts from the click
    const clicked = clock.now;
    await expect(engine.decline('p4')).resolves.toBe(true);
    expect(engine.statusOf('p4')?.status).toBe('declined');
    expect(notices(sent)).toHaveLength(1);
    expect(notices(sent)[0]?.request).toStrictEqual({ probeId: 'p4', withhold: true });
    expect(notices(sent)[0]?.at).toBe(clicked + TICK_MS);
  });

  it('an answer that is queued but cannot be recorded ends the same way', async () => {
    const { engine, clock, sent, open } = rig({ rejectAnswers: true });
    await open();
    engine.submit(item(probe('p5', COUNT_401)), SCOPE);
    await engine.settled();
    expect(notices(sent)).toHaveLength(0); // still queued for its tick
    clock.now += TICK_MS;
    const tickAt = clock.now;
    await engine.tick(tickAt);
    await engine.settled();
    expect(engine.statusOf('p5')?.status).toBe('withheld');
    expect(notices(sent)).toHaveLength(1);
    expect(notices(sent)[0]?.at).toBe(tickAt + TICK_MS);
  });

  it('a probe that is answered sends no notice', async () => {
    const { engine, clock, sent, open } = rig();
    await open();
    engine.submit(item(probe('p6', COUNT_401)), SCOPE);
    await engine.settled();
    clock.now += TICK_MS;
    await engine.tick(clock.now);
    await engine.settled();
    expect(engine.statusOf('p6')?.status).toBe('released');
    expect(answers(sent)).toHaveLength(1);
    expect(notices(sent)).toHaveLength(0);
  });
});
