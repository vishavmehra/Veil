// THE one file that wires the browser engine (technical-doc §1.3, D-42). If the engine has to move to a companion
// page (fallback F1), this is the file that moves. Platform access arrives through `deps.invoke`; the file itself
// is read and evaluated in a Web Worker (`engine.worker.ts`) whose rows never cross back to this thread.
//
// One probe's path (flow.md §4, from node H): repeat the gate decision locally with the account as it stood before the
// charge (D-38) -> type the probe -> wait until the page is visible -> evaluate in the worker (within EVAL_TIMEOUT_MS) ->
// check the shape again here (P-7) -> queue -> release on a tick (technical-doc §5.5) -> `gate.recordAnswer` with
// exactly { probeId, value, tick, fileHash }. Any failure on the way releases nothing and shows "withheld" (D-30); the charge
// stands, so nothing here refunds, retries or explains. The asker is told, once and in one way (SEC-12): a charged probe
// that does not release sends `gate.recordAnswer` with `{ probeId, withhold: true }`, TICK_MS after the local event that
// ended it, whatever the reason (timeout, failure, a decision that does not repeat, no file, a decline). Without that,
// whether an answer came, and when, would depend on the data even for a Public probe that costs nothing.
import {
  decide,
  EMPTY_QUEUE,
  enqueue,
  EVAL_TIMEOUT_MS,
  MAX_ANSWERS_PER_TICK,
  MAX_FILE_BYTES,
  nextTickAt,
  parseProbe,
  releaseDue,
  TICK_MS,
  typeProbe,
} from '@veil/core';
import type { Accounts, AnswerValue, InboxItem, LedgerAccount, ReleaseQueue, TypedProbe } from '@veil/core';
import { checkShape } from '@veil/core/browser';
import type { Invoke } from './bridge';
import type { FileSummary, HostRequest, HostResponse, LabelOverrides } from './engine.kernel';
import { schemaFor } from './engine.kernel';
import { RELATIONSHIP_SCOPE } from './scope';

// ---- Errors the screens turn into copy ----

export type EngineErrorCode = 'too-large' | 'unreadable' | 'unknown-schema' | 'timeout' | 'eval-failed';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  /** The parser's own fixed message for `unreadable`, else empty. It never quotes the file. */
  readonly reason: string;

  constructor(code: EngineErrorCode, reason = '') {
    super(code);
    this.name = 'EngineError';
    this.code = code;
    this.reason = reason;
  }
}

// ---- The row evaluator: a transport to the host that holds the rows ----

export interface RowEvaluator {
  load(file: Blob, schemaId: string, overrides: LabelOverrides): Promise<{ fileHash: string; summary: FileSummary }>;
  evaluate(typed: TypedProbe, schemaId: string, overrides: LabelOverrides, timeoutMs: number): Promise<AnswerValue>;
}

type Transport = (request: HostRequest) => Promise<HostResponse>;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new EngineError('timeout'));
    }, ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new EngineError('eval-failed'));
      },
    );
  });
}

/** Wrap any transport (a Worker, or the in-process host in tests) as a `RowEvaluator`. */
export function evaluatorFromTransport(send: Transport): RowEvaluator {
  let counter = 0;
  return {
    async load(file, schemaId, overrides) {
      const res = await send({ kind: 'load', id: ++counter, file, schemaId, overrides });
      if (res.kind === 'loaded') return { fileHash: res.fileHash, summary: res.summary };
      throw new EngineError('unreadable', res.kind === 'load-failed' ? res.reason : '');
    },
    async evaluate(typed, schemaId, overrides, timeoutMs) {
      // ponytail: a timed-out evaluation keeps running in the worker and its late result is ignored; the worker
      // evaluates one request at a time. Terminate and reload the file if timeouts ever become common.
      const res = await withTimeout(send({ kind: 'eval', id: ++counter, typed, schemaId, overrides }), timeoutMs);
      if (res.kind === 'value') return res.value;
      throw new EngineError('eval-failed');
    },
  };
}

/** The browser evaluator: one Web Worker that owns the rows. VERIFY IN FORGE: file workers under the frame's CSP (U-01). */
export function createWorkerEvaluator(): RowEvaluator {
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url));
  const waiting = new Map<number, (response: HostResponse) => void>();
  worker.onmessage = (event: MessageEvent<HostResponse>) => {
    waiting.get(event.data.id)?.(event.data);
    waiting.delete(event.data.id);
  };
  return evaluatorFromTransport(
    (request) =>
      new Promise<HostResponse>((resolve) => {
        waiting.set(request.id, resolve);
        worker.postMessage(request);
      }),
  );
}

// ---- The repeat check's account (D-38) ----

/**
 * The account as it stood before this probe's charge: `spentAfter - cost` of the entry for the probe, else the current
 * balance minus the decided cost. `decide` is then run against it, so landing exactly on the budget still passes.
 */
export function preChargeAccount(account: LedgerAccount, probeId: string, decidedCost: number): LedgerAccount {
  const entry = account.entries.find((e) => e.ref === probeId && e.kind === 'probe');
  const spent = entry !== undefined ? entry.spentAfter - entry.costBits : account.spentBits - decidedCost;
  return { ...account, spentBits: Math.max(0, spent) };
}

// ---- The engine ----

export type ProbeStatus = 'pending' | 'checking' | 'evaluating' | 'queued' | 'released' | 'withheld' | 'declined' | 'refused';

export interface ProbeRecord {
  probeId: string;
  status: ProbeStatus;
  costBits: number;
  /** The value that left, or is waiting to. Kept on this device so the owner can see what was answered. */
  value?: AnswerValue;
  tick?: number;
}

export interface EngineFile {
  name: string;
  size: number;
  fileHash: string;
  summary: FileSummary;
}

export interface EngineDeps {
  invoke: Invoke;
  evaluator: RowEvaluator;
  now?: () => number;
  /** Resolves after `ms` (a timer by default). Tests pass one that advances their own clock. */
  wait?: (ms: number) => Promise<void>;
  /** Default true: release on a timer aligned to tick boundaries. Tests turn it off and call `tick`. */
  autoTick?: boolean;
}

/**
 * A hidden page's timers and worker are throttled or frozen by the browser, so the wall-clock bound on an evaluation
 * would run out before the evaluation ran, and the answer would be withheld for no reason the data gave (live check 2,
 * bug 2). Evaluation therefore waits until the page is shown. The wait depends on the person, never on the file.
 */
function pageVisible(): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const shown = (): void => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', shown);
      resolve();
    };
    document.addEventListener('visibilitychange', shown);
  });
}

export interface Engine {
  file(): EngineFile | undefined;
  loadFile(file: Blob & { name?: string }, schemaId: string, overrides: LabelOverrides): Promise<EngineFile>;
  /** Replace the policy this device applies. A new schema id re-reads the open file with it. */
  setPolicy(schemaId: string, overrides: LabelOverrides): Promise<void>;
  /** Start the pipeline for one inbox item. Ignored if it is already past `pending`. */
  submit(item: InboxItem, scope: string): void;
  /**
   * The owner declines: nothing is released, the backend records it (`gate.recordAnswer` with `withhold`) and tells the
   * asker, and the charge stands (D-38).
   * Resolves true once the backend has it. Resolves false when the backend says the probe is already closed, and rejects
   * when the call fails; in both cases the local status goes back to what it was, so the owner can try again.
   */
  decline(probeId: string): Promise<boolean>;
  statusOf(probeId: string): ProbeRecord | undefined;
  tick(nowMs: number): Promise<void>;
  /** Resolves when everything submitted so far has finished its local steps (tests and the demo use it). */
  settled(): Promise<void>;
  subscribe(listener: () => void): () => void;
  version(): number;
}

export function createEngine(deps: EngineDeps): Engine {
  const now = deps.now ?? (() => Date.now());
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms)));
  const autoTick = deps.autoTick ?? true;
  const records = new Map<string, ProbeRecord>();
  const notices = new Set<Promise<void>>(); // withheld notices still waiting out their delay
  const hashes = new Map<string, string>(); // probeId -> hash of the file the answer was computed from
  const listeners = new Set<() => void>();
  let version = 0;
  let queue: ReleaseQueue = EMPTY_QUEUE;
  let chain: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let file: EngineFile | undefined;
  let source: Blob | undefined;
  let policy: { schemaId: string; overrides: LabelOverrides } = { schemaId: 'har/1', overrides: {} };

  const changed = (): void => {
    version++;
    for (const l of listeners) l();
  };
  const put = (probeId: string, patch: Partial<ProbeRecord> & { status: ProbeStatus }): void => {
    const prev = records.get(probeId);
    records.set(probeId, { probeId, costBits: prev?.costBits ?? 0, ...(prev ?? {}), ...patch });
    changed();
  };
  /** The one notice for a charged probe that is not released: sent TICK_MS after `since`, whatever ended the probe. */
  async function sendWithheld(probeId: string, since: number): Promise<{ ok: boolean }> {
    await wait(Math.max(0, since + TICK_MS - now()));
    return deps.invoke('gate.recordAnswer', { probeId, withhold: true });
  }
  /** Shows "withheld" here at once and tells the asker after the fixed delay. A failed send changes nothing: the charge stands. */
  const withhold = (probeId: string, since: number): void => {
    put(probeId, { status: 'withheld' });
    const sending: Promise<void> = sendWithheld(probeId, since).then(
      () => undefined,
      () => undefined,
    );
    notices.add(sending);
    void sending.then(() => notices.delete(sending));
  };

  async function readAccounts(item: InboxItem, scope: string, cost: number): Promise<Accounts> {
    const partner = item.probe.sender;
    const [ticket, relationship] = await Promise.all([
      deps.invoke('ledger.get', { partner, scope }),
      deps.invoke('ledger.get', { partner, scope: RELATIONSHIP_SCOPE }),
    ]);
    return {
      ticket: preChargeAccount(ticket, item.probe.id, cost),
      relationship: preChargeAccount(relationship, item.probe.id, cost),
    };
  }

  /** Runs one probe to the queue. True when an answer is queued; false for every other end (the caller says "withheld"). */
  async function attempt(item: InboxItem, scope: string): Promise<boolean> {
    const { probe, decision } = item;
    if (decision.kind !== 'release' || file === undefined) return false;
    const schema = schemaFor(policy.schemaId, policy.overrides);
    if (schema === undefined || probe.schemaId !== policy.schemaId) return false;

    // 1. Repeat the decision here, from the probe text and the schema, with the pre-charge balance (D-38). The backend
    // already verified the signature; this device holds no partner keys, so only the type and budget are repeated.
    const local = decide(probe, schema, await readAccounts(item, scope, decision.costBits), () => true);
    if (local.kind !== 'release' || local.costBits !== decision.costBits) return false;

    // 2. Type it again from the text: the evaluator is only ever given what this device derived itself.
    const typed = typeProbe(probe, parseProbe(probe.text), schema);

    // 3. Evaluate in the worker, with the file's rows, once the page is visible so the bound is not lost to a hidden
    // page's throttling. Then check the shape here too (P-7).
    await pageVisible();
    put(probe.id, { status: 'evaluating' });
    const hash = file.fileHash;
    const value = await deps.evaluator.evaluate(typed, policy.schemaId, policy.overrides, EVAL_TIMEOUT_MS);
    const groups = typed.ast.group === undefined ? 0 : typed.ast.group.values.length + 1;
    checkShape(typed.shape, value, { schema, groups });

    // 4. Queue for the next tick. The answer waits here; it is not recorded yet.
    hashes.set(probe.id, hash);
    queue = enqueue(queue, { probeId: probe.id, value, costBits: local.costBits, tick: -1 });
    put(probe.id, { status: 'queued', value });
    schedule();
    return true;
  }

  async function run(item: InboxItem, scope: string): Promise<void> {
    const began = now();
    let queued = false;
    try {
      queued = await attempt(item, scope);
    } catch {
      // A timeout, a failed evaluator, a lying one: all the same end, and none says why (D-30).
    }
    if (!queued) withhold(item.probe.id, began);
  }

  async function tick(nowMs: number): Promise<void> {
    const release = releaseDue(queue, nowMs, TICK_MS, MAX_ANSWERS_PER_TICK);
    queue = release.queue;
    for (const answer of release.released) {
      const fileHash = hashes.get(answer.probeId) ?? file?.fileHash ?? '';
      try {
        // The whole payload, spelled out: never a spread of anything that holds more (I-1).
        await deps.invoke('gate.recordAnswer', {
          probeId: answer.probeId,
          value: answer.value,
          tick: answer.tick,
          fileHash,
        });
        put(answer.probeId, { status: 'released', tick: answer.tick });
      } catch {
        withhold(answer.probeId, now());
      }
    }
  }

  function schedule(): void {
    if (!autoTick || timer !== undefined || queue.pending.length === 0) return;
    const wait = Math.max(0, nextTickAt(now(), TICK_MS) - now()) + 1;
    timer = setTimeout(() => {
      timer = undefined;
      void tick(now()).then(schedule, schedule);
    }, wait);
  }

  async function open(blob: Blob & { name?: string }, schemaId: string, overrides: LabelOverrides): Promise<EngineFile> {
    if (blob.size > MAX_FILE_BYTES) throw new EngineError('too-large');
    if (schemaFor(schemaId, overrides) === undefined) throw new EngineError('unknown-schema');
    const loaded = await deps.evaluator.load(blob, schemaId, overrides);
    source = blob;
    policy = { schemaId, overrides };
    file = { name: blob.name ?? 'file', size: blob.size, fileHash: loaded.fileHash, summary: loaded.summary };
    changed();
    return file;
  }

  return {
    file: () => file,
    loadFile: open,
    async setPolicy(schemaId, overrides) {
      const reread = source !== undefined && schemaId !== policy.schemaId;
      policy = { schemaId, overrides };
      if (reread && source !== undefined) await open(source, schemaId, overrides);
      else changed();
    },
    submit(item, scope) {
      const prev = records.get(item.probe.id);
      if (prev !== undefined && prev.status !== 'pending') return;
      put(item.probe.id, {
        status: item.decision.kind === 'release' ? 'checking' : 'refused',
        costBits: item.decision.kind === 'release' ? item.decision.costBits : 0,
      });
      if (item.decision.kind !== 'release') return;
      chain = chain.then(() => run(item, scope)).catch(() => withhold(item.probe.id, now()));
    },
    async decline(probeId) {
      const prev = records.get(probeId);
      if (prev !== undefined && prev.status !== 'pending') return false; // already on its way out or closed here
      put(probeId, { status: 'declined' });
      const undo = (): void => {
        if (prev === undefined) records.delete(probeId);
        else records.set(probeId, prev);
        changed();
      };
      try {
        const { ok } = await sendWithheld(probeId, now()); // the same notice, the same delay as any other end
        if (!ok) undo();
        return ok;
      } catch (e) {
        undo();
        throw e;
      }
    },
    statusOf: (probeId) => records.get(probeId),
    tick,
    settled: () => chain.then(() => Promise.all([...notices])).then(() => undefined),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => version,
  };
}
