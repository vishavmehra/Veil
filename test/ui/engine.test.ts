// The browser engine, with the bridge mocked and the row host run in-process (the Worker is only a transport).
// Guards I-1 (no file content leaves), I-2/D-38 (repeat check on the pre-charge account), D-30 (a failure is "withheld",
// never a visible error) and the release tick (technical-doc §5.5).
import { describe, expect, it } from 'vitest';
import {
  decide,
  HAR_SCHEMA,
  MAX_ANSWERS_PER_TICK,
  MAX_FILE_BYTES,
  parseProbe,
  TICK_MS,
  typeProbe,
} from '@veil/core';
import type { Accounts, AnswerValue, InboxItem, LedgerAccount, Probe } from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import sampleText from '../../demo/trace.sample.har?raw';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, EngineError, evaluatorFromTransport, preChargeAccount } from '../../static/shared/engine';
import type { RowEvaluator } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:ACME-12';
const COUNT_401 = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]'; // Public, 0 bits
const COOKIE_SAME = 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool'; // Secret, 1 bit

const probe = (id: string, text: string): Probe => ({ id, text, schemaId: 'har/1', sender: PARTNER, sig: 'sig' });

function account(scope: string, budget: number, spent: number, entries: LedgerAccount['entries'] = []): LedgerAccount {
  return { partner: PARTNER, scope, budgetBits: budget, spentBits: spent, entries };
}

const fresh = (): Accounts => ({ ticket: account(SCOPE, 16, 0), relationship: account('relationship', 64, 0) });

/** What the backend would have put in the inbox: the real gate decision for a fresh account. */
function inboxItem(p: Probe): InboxItem {
  return { probe: p, decision: decide(p, HAR_SCHEMA, fresh(), () => true) };
}

interface Call {
  name: string;
  request: unknown;
}

/** A bridge that answers `ledger.get` from a table and records everything the engine sends. */
function fakeBridge(
  ledger: Record<string, LedgerAccount> = {},
  decline: () => Promise<{ ok: boolean }> = () => Promise.resolve({ ok: true }),
) {
  const calls: Call[] = [];
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'ledger.get') {
      const scope = (request as { scope: string }).scope;
      const found = ledger[scope] ?? (scope === 'relationship' ? fresh().relationship : fresh().ticket);
      return Promise.resolve(found as never);
    }
    if (name === 'gate.recordAnswer') {
      // A withhold is the same resolver without a value; only that form goes to the decline stub.
      if ('withhold' in (request as object)) return decline() as never;
      return Promise.resolve({ ok: true } as never);
    }
    return Promise.reject(new Error(`unexpected resolver ${name}`));
  };
  return { invoke, calls };
}

const localEvaluator = (): RowEvaluator => evaluatorFromTransport(createRowHost());
/** The withheld notice waits TICK_MS before it is sent (SEC-12); these tests are about what is sent, not how long it waits. */
const noWait = (): Promise<void> => Promise.resolve();

async function openEngine(
  evaluator: RowEvaluator = localEvaluator(),
  ledger?: Record<string, LedgerAccount>,
  decline?: () => Promise<{ ok: boolean }>,
) {
  const bridge = fakeBridge(ledger, decline);
  const engine = createEngine({ invoke: bridge.invoke, evaluator, autoTick: false, now: () => 0, wait: noWait });
  const file = await engine.loadFile(Object.assign(new Blob([sampleText]), { name: 'trace.har' }), 'har/1', {});
  return { engine, file, ...bridge };
}

const isWithhold = (c: Call): boolean => 'withhold' in (c.request as object);
/** The answers sent to the backend (a withhold is not an answer). */
const recorded = (calls: readonly Call[]): Call[] =>
  calls.filter((c) => c.name === 'gate.recordAnswer' && !isWithhold(c));

describe('engine: the whole path of one probe', () => {
  it('parse -> type -> evaluate -> shape check -> recordAnswer, with exactly { probeId, value, tick, fileHash }', async () => {
    const { engine, file, calls } = await openEngine();
    expect(file.fileHash).toBe(sha256Hex(new TextEncoder().encode(sampleText)));
    const item = inboxItem(probe('p1', COUNT_401));
    expect(item.decision).toEqual({ kind: 'release', costBits: 0 });

    engine.submit(item, SCOPE);
    await engine.settled();
    expect(engine.statusOf('p1')).toMatchObject({ status: 'queued', value: 2 }); // the demo trace has 401s: bucket 2
    expect(recorded(calls)).toHaveLength(0); // nothing is recorded before a tick

    await engine.tick(10 * TICK_MS);
    expect(engine.statusOf('p1')).toMatchObject({ status: 'released', tick: 10 });
    const [call] = recorded(calls);
    expect(call?.request).toStrictEqual({ probeId: 'p1', value: 2, tick: 10, fileHash: file.fileHash });
    expect(Object.keys(call?.request as object).sort()).toEqual(['fileHash', 'probeId', 'tick', 'value']);
  });

  it('I-1: no request to the backend contains a record field, a file byte or a sentinel from the file', async () => {
    const { engine, calls } = await openEngine();
    engine.submit(inboxItem(probe('p1', COUNT_401)), SCOPE);
    engine.submit(inboxItem(probe('p2', COOKIE_SAME)), SCOPE);
    await engine.settled();
    await engine.tick(1 * TICK_MS);

    const wire = JSON.stringify(calls);
    expect(wire).not.toContain('VEILMARK'); // the sentinel planted in every Secret and Sealed value of the sample
    expect(wire).not.toContain('Bearer');
    expect(wire).not.toContain('header.cookie');
    for (const call of calls) {
      expect(['ledger.get', 'gate.recordAnswer']).toContain(call.name);
      if (call.name === 'ledger.get') expect(Object.keys(call.request as object).sort()).toEqual(['partner', 'scope']);
    }
    for (const call of recorded(calls)) {
      const { value } = call.request as { value: AnswerValue };
      expect(['boolean', 'number']).toContain(typeof value); // a bounded value, never text
    }
  });

  it('a Secret probe is answered and its cost shown; the cookies differ, so the answer is false', async () => {
    const { engine, calls } = await openEngine();
    const item = inboxItem(probe('p2', COOKIE_SAME));
    expect(item.decision).toEqual({ kind: 'release', costBits: 1 });
    engine.submit(item, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(recorded(calls)[0]?.request).toMatchObject({ probeId: 'p2', value: false });
    expect(engine.statusOf('p2')?.costBits).toBe(1);
  });
});

describe('engine: the repeat check (D-38)', () => {
  it('uses the pre-charge balance: a charge that landed exactly on the budget still passes', async () => {
    // The backend charged 1 bit and the ticket is now at 16 of 16. Run against that balance, `decide` would refuse.
    const entry = { n: 15, at: 't', kind: 'probe' as const, ref: 'p2', costBits: 1, spentAfter: 16 };
    const ledger = { [SCOPE]: account(SCOPE, 16, 16, [entry]), relationship: account('relationship', 64, 1) };
    const { engine, calls } = await openEngine(localEvaluator(), ledger);
    expect(decide(probe('p2', COOKIE_SAME), HAR_SCHEMA, { ticket: ledger[SCOPE] as LedgerAccount, relationship: ledger.relationship as LedgerAccount }, () => true).kind).toBe('refuse');

    engine.submit({ probe: probe('p2', COOKIE_SAME), decision: { kind: 'release', costBits: 1 } }, SCOPE);
    await engine.settled();
    expect(engine.statusOf('p2')?.status).toBe('queued');
    await engine.tick(TICK_MS);
    expect(recorded(calls)).toHaveLength(1);
  });

  it('preChargeAccount: spentAfter minus cost from the probe entry, else the balance minus the decided cost', () => {
    const entry = { n: 0, at: 't', kind: 'probe' as const, ref: 'px', costBits: 3, spentAfter: 7 };
    expect(preChargeAccount(account(SCOPE, 16, 9, [entry]), 'px', 3).spentBits).toBe(4);
    expect(preChargeAccount(account(SCOPE, 16, 9), 'unknown', 3).spentBits).toBe(6);
    expect(preChargeAccount(account(SCOPE, 16, 1), 'unknown', 3).spentBits).toBe(0);
  });

  it('withholds when the local decision differs from the backend decision, and records nothing', async () => {
    const { engine, calls } = await openEngine();
    // The backend claims the cookie probe is free. Typed locally it costs 1 bit: the two do not agree.
    engine.submit({ probe: probe('p2', COOKIE_SAME), decision: { kind: 'release', costBits: 0 } }, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(engine.statusOf('p2')?.status).toBe('withheld');
    expect(recorded(calls)).toHaveLength(0);
  });

  it('never evaluates a refused probe', async () => {
    const { engine, calls } = await openEngine();
    const text = 'from requests where query("email") == "x@y.example" return exists() as bool'; // Sealed
    const item = inboxItem(probe('p3', text));
    expect(item.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    engine.submit(item, SCOPE);
    await engine.settled();
    expect(engine.statusOf('p3')?.status).toBe('refused');
    expect(calls).toHaveLength(0);
  });
});

describe('engine: failure is "withheld" and the charge stands (D-30, D-38)', () => {
  it('a decline releases nothing; the one thing it sends is the probe id with withhold: true', async () => {
    const { engine, calls } = await openEngine();
    const done = engine.decline('p1');
    expect(engine.statusOf('p1')?.status).toBe('declined'); // shown at once, before the backend has answered
    await expect(done).resolves.toBe(true);
    engine.submit(inboxItem(probe('p1', COUNT_401)), SCOPE); // too late: it is already declined
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(engine.statusOf('p1')?.status).toBe('declined');
    expect(recorded(calls)).toHaveLength(0);
    expect(calls.map((c) => c.name)).toEqual(['gate.recordAnswer']); // no ledger read, no answer
    expect(calls[0]?.request).toStrictEqual({ probeId: 'p1', withhold: true });
  });

  it('a decline the backend cannot take is undone locally, so the owner can answer or try again', async () => {
    const closed = await openEngine(undefined, undefined, () => Promise.resolve({ ok: false }));
    await expect(closed.engine.decline('p1')).resolves.toBe(false);
    expect(closed.engine.statusOf('p1')).toBeUndefined();

    let fail = true;
    const flaky = await openEngine(undefined, undefined, () =>
      fail ? Promise.reject(new Error('network')) : Promise.resolve({ ok: true }),
    );
    await expect(flaky.engine.decline('p1')).rejects.toThrow('network');
    expect(flaky.engine.statusOf('p1')).toBeUndefined();
    fail = false;
    await expect(flaky.engine.decline('p1')).resolves.toBe(true);
    expect(flaky.engine.statusOf('p1')?.status).toBe('declined');
  });

  it('a probe already being answered cannot be declined, and nothing is sent', async () => {
    const { engine, calls } = await openEngine();
    engine.submit(inboxItem(probe('p1', COUNT_401)), SCOPE);
    await engine.settled();
    await expect(engine.decline('p1')).resolves.toBe(false);
    expect(engine.statusOf('p1')?.status).toBe('queued');
    expect(calls.some(isWithhold)).toBe(false);
  });

  it('an evaluator that fails releases nothing and shows no reason', async () => {
    const failing: RowEvaluator = {
      load: (file, schemaId, overrides) => localEvaluator().load(file, schemaId, overrides),
      evaluate: () => Promise.reject(new EngineError('eval-failed')),
    };
    const { engine, calls } = await openEngine(failing);
    engine.submit(inboxItem(probe('p1', COUNT_401)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(engine.statusOf('p1')).toMatchObject({ status: 'withheld' });
    expect(recorded(calls)).toHaveLength(0);
  });

  it('a value outside the declared shape is stopped on this thread too (P-7)', async () => {
    const lying: RowEvaluator = {
      load: (file, schemaId, overrides) => localEvaluator().load(file, schemaId, overrides),
      evaluate: () => Promise.resolve(99), // a bucket index the shape does not have
    };
    const { engine, calls } = await openEngine(lying);
    engine.submit(inboxItem(probe('p1', COUNT_401)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(engine.statusOf('p1')?.status).toBe('withheld');
    expect(recorded(calls)).toHaveLength(0);
  });

  it('a rejected recordAnswer shows as withheld', async () => {
    const { engine, invoke } = await openEngine();
    const rejecting: Invoke = (name, request) =>
      name === 'gate.recordAnswer' ? Promise.reject(new Error('shape')) : invoke(name, request);
    const e2 = createEngine({
      invoke: rejecting,
      evaluator: localEvaluator(),
      autoTick: false,
      now: () => 0,
      wait: noWait,
    });
    await e2.loadFile(new Blob([sampleText]), 'har/1', {});
    e2.submit(inboxItem(probe('p1', COUNT_401)), SCOPE);
    await e2.settled();
    await e2.tick(TICK_MS);
    expect(e2.statusOf('p1')?.status).toBe('withheld');
    expect(engine.file()).toBeDefined();
  });
});

describe('engine: release ticks (technical-doc §5.5)', () => {
  it('releases at most MAX_ANSWERS_PER_TICK per tick, oldest first, and nothing more within the same tick', async () => {
    const { engine, calls } = await openEngine();
    const ids = Array.from({ length: MAX_ANSWERS_PER_TICK + 2 }, (_, i) => `q${i}`);
    for (const id of ids) engine.submit(inboxItem(probe(id, COUNT_401)), SCOPE);
    await engine.settled();

    await engine.tick(5 * TICK_MS);
    expect(recorded(calls).map((c) => (c.request as { probeId: string }).probeId)).toEqual(ids.slice(0, MAX_ANSWERS_PER_TICK));
    await engine.tick(5 * TICK_MS + 1); // same tick: nothing more
    expect(recorded(calls)).toHaveLength(MAX_ANSWERS_PER_TICK);

    await engine.tick(6 * TICK_MS);
    expect(recorded(calls)).toHaveLength(ids.length);
    expect(engine.statusOf('q0')?.tick).toBe(5);
    expect(engine.statusOf(ids[ids.length - 1] ?? '')?.tick).toBe(6);
  });
});

describe('engine: the file', () => {
  it('reads and hashes it locally, and the summary holds counts only', async () => {
    const { file } = await openEngine();
    expect(file.summary.records).toBeGreaterThan(10);
    expect(file.summary.secretValues).toBeGreaterThan(0);
    expect(file.summary.sealedValues).toBeGreaterThan(0);
    expect(JSON.stringify(file)).not.toContain('VEILMARK');
  });

  it('refuses a file over the size limit before reading it', async () => {
    const big = new Blob([]);
    Object.defineProperty(big, 'size', { value: MAX_FILE_BYTES + 1 });
    const engine = createEngine({ invoke: fakeBridge().invoke, evaluator: localEvaluator(), autoTick: false });
    await expect(engine.loadFile(big, 'har/1', {})).rejects.toMatchObject({ code: 'too-large' });
  });

  it('says so, with the parser\'s fixed message, when the file is not a HAR', async () => {
    const engine = createEngine({ invoke: fakeBridge().invoke, evaluator: localEvaluator(), autoTick: false });
    await expect(engine.loadFile(new Blob(['secret-looking text, not json']), 'har/1', {})).rejects.toMatchObject({
      code: 'unreadable',
      reason: expect.not.stringContaining('secret-looking') as unknown,
    });
  });

  it('types a probe the same way the gate does (the evaluator is handed what this thread derived)', () => {
    const typed = typeProbe(probe('p', COOKIE_SAME), parseProbe(COOKIE_SAME), HAR_SCHEMA);
    expect(typed).toMatchObject({ resultLabel: 'secret', costBits: 1 });
  });
});
