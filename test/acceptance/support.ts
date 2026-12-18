// Plumbing shared by the acceptance tests (not a test file). Two fake sites talk through their real inbound handlers
// (`test/backend/harness.ts`); the data owner's browser is the real engine (`static/shared/engine.ts`) with the real
// row host, fed the real sample file and calling the owner's real resolvers. Nothing is mocked above the platform.
import { AGENT_MAX_PROBES, TICK_MS } from '@veil/core';
import type { Engine } from '../../static/shared/engine';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';
import type { Invoke } from '../../static/shared/bridge';
import sampleHar from '../../demo/trace.sample.har?raw';
import { HANDLERS } from '../../src/resolvers';
import type { ProveFn } from '../../static/shared/prover';
import { ask, call, makeSite, pair, SCOPE, type Site } from '../backend/harness';

export const SAMPLE_HAR: string = sampleHar;

/** What the Forge bridge does in the browser: run the named resolver on this site, as an admin with no panel. */
export const invokeOn =
  (s: Site): Invoke =>
  (name, request) =>
    (HANDLERS[name] as (d: Site['deps'], r: unknown, c: unknown) => Promise<never>)(s.deps, request, {});

/** The data owner's open browser tab: an engine with a file loaded, and a way to let it answer what is waiting. */
export interface Device {
  engine: Engine;
  /** Submits every probe in the owner's inbox for `scope`, then ticks until nothing is left queued. */
  drain(scope: string): Promise<void>;
}

/** `record` sees every call the browser makes to the backend: the whole of what this device sends anywhere. */
export async function openDevice(
  site: Site,
  har: string = SAMPLE_HAR,
  record?: (name: string, request: unknown) => void,
  schemaId = 'har/1',
): Promise<Device> {
  const backend = invokeOn(site);
  const invoke: Invoke = (name, request) => {
    record?.(name, request);
    return backend(name, request);
  };
  const engine = createEngine({
    invoke,
    evaluator: evaluatorFromTransport(createRowHost()),
    autoTick: false,
    now: () => site.clock.now,
    wait: () => Promise.resolve(), // the withheld notice's fixed delay is not what these tests are about
  });
  await engine.loadFile(Object.assign(new Blob([har]), { name: 'trace.har' }), schemaId, {});
  let tickNo = 1;
  return {
    engine,
    async drain(scope) {
      const inbox = await call(site, 'probe.inbox', { scope });
      for (const item of inbox) engine.submit(item, scope);
      await engine.settled();
      for (let guard = 0; guard < 20 && inbox.some((i) => engine.statusOf(i.probe.id)?.status === 'queued'); guard++) {
        await engine.tick(tickNo++ * TICK_MS);
      }
      await engine.settled();
    },
  };
}

export interface AgentRun {
  /** The JSON `agent.next` returned when it stopped. */
  diagnosis: string;
  provider: string;
  sent: { id: string; text: string }[];
}

/** The panel's agent loop (`PanelApp.askAgent`): ask `agent.next`, send what it says, let the owner's device answer, repeat. */
export async function runAgent(asker: Site, ownerOrg: string, device: Device, scope = SCOPE, schemaId?: string): Promise<AgentRun> {
  const sent: AgentRun['sent'] = [];
  for (let i = 0; i < AGENT_MAX_PROBES; i++) {
    const next = await call(asker, 'agent.next', schemaId === undefined ? { scope } : { scope, schemaId });
    if ('diagnosis' in next) return { diagnosis: next.diagnosis, provider: next.provider, sent };
    asker.clock.now += 1000; // a real run spends seconds per question: ids (ULIDs) then sort in the order sent
    sent.push({ id: await ask(asker, ownerOrg, next.probeText, scope, schemaId), text: next.probeText });
    await device.drain(scope);
  }
  throw new Error('the agent did not conclude');
}

/** Every string in a JSON-ish structure, however deeply nested. */
export function allStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) allStrings(x, out);
  else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) allStrings(x, out);
  return out;
}

// ---- The supplier side of a verified date, on fakes (the real Groth16 run is `test/circuits/backend.verify.test.ts`) ----

export const CIRCUIT_ID = 'c'.repeat(64);

/** A prover that returns the public values a real one would for this witness; the sites' fake verifier accepts it. */
export const fakeProve: ProveFn = (input) => {
  const scalar = (k: string): string => {
    const v = input[k];
    return typeof v === 'string' ? v : '';
  };
  return Promise.resolve({
    proof: { pi_a: ['1', '2', '1'] },
    publicSignals: [scalar('commitment'), scalar('milestoneRef'), scalar('milestoneIdx'), scalar('boundDays')],
    circuitId: CIRCUIT_ID,
    verifiedHere: true,
    ms: 1,
  });
};

const issue = (s: Site, key: string, days: number, blockedBy: string[], resolved = false): void => {
  s.platform.jira.issues.set(key, { key, summary: key, resolved, remainingSeconds: days * 8 * 3600, blockedBy, blocks: [] });
};

/** SUP-3 (2 days) waits for SUP-2 (3 days): the longest path is 5 working days, so the step is 5. */
export function seedSupplierPlan(s: Site): void {
  issue(s, 'SUP-3', 2, ['SUP-2']);
  issue(s, 'SUP-2', 3, ['SUP-1']);
  issue(s, 'SUP-1', 9, [], true); // finished work is not a task
}

/** A 4-day blocking task is added to the milestone: the longest path becomes 6 days, so the step is 7. */
export function addBlockingTask(s: Site): void {
  issue(s, 'SUP-4', 4, []);
  issue(s, 'SUP-3', 2, ['SUP-2', 'SUP-4']);
}

export const DATE_ISSUE = 'CUST-7';
export const MILESTONE = 'SUP-3';

/** A supplier with a plan and a customer that has asked for a date on `CUST-7`, paired, both accepting the fake circuit. */
export async function pairForDates(): Promise<{ sup: Site; cust: Site; orgSup: string; orgCust: string }> {
  const sup = makeSite('sup');
  const cust = makeSite('cust');
  const { orgA: orgSup, orgB: orgCust } = await pair(sup, cust);
  seedSupplierPlan(sup);
  for (const s of [sup, cust]) s.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
  await call(cust, 'schedule.request', { partner: orgSup, issueKey: DATE_ISSUE, milestoneRef: MILESTONE });
  return { sup, cust, orgSup, orgCust };
}
