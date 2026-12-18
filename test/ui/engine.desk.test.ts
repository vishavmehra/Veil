// P2 other support desks through the browser engine: a ticket export is dropped on the portal, read in this page, a probe
// about it is answered here, and only the bounded value goes to the backend (I-1). The row host runs in-process; the
// Worker is only a transport. The same checks run for each desk and each file format it writes.
import { describe, expect, it } from 'vitest';
import { decide, SCHEMAS, TICK_MS } from '@veil/core';
import type { Accounts, InboxItem, LedgerAccount, Probe } from '@veil/core';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';
import {
  FRESHDESK_CSV,
  FRESHDESK_JSON,
  SECRET_MARK,
  SERVICENOW_CSV,
  SERVICENOW_RECORDS_KEY,
  SERVICENOW_RESULT,
  ZENDESK_CSV,
  ZENDESK_NDJSON,
  ZENDESK_WRAPPED,
} from '../parsers/desk-samples';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:DESK-1';

interface Case {
  desk: string;
  schemaId: string;
  format: string;
  file: string;
  publicCount: string;
  secretExists: string;
  sealedFilter: string;
}

const CASES: Case[] = [
  ...[
    ['NDJSON', ZENDESK_NDJSON],
    ['wrapped JSON', ZENDESK_WRAPPED],
    ['CSV', ZENDESK_CSV],
  ].map(([format, file]) => ({
    desk: 'Zendesk',
    schemaId: 'zendesk-tickets/1',
    format: format as string,
    file: file as string,
    publicCount: 'from lines where zd_has_assignee == 0 return count() in buckets [0, 1, 2, 3]',
    secretExists: 'from lines where zd_organization == "x" return exists() as bool',
    sealedFilter: 'from lines where zd_subject == "x" return exists() as bool',
  })),
  ...[
    ['JSON', FRESHDESK_JSON],
    ['CSV', FRESHDESK_CSV],
  ].map(([format, file]) => ({
    desk: 'Freshdesk',
    schemaId: 'freshdesk-tickets/1',
    format: format as string,
    file: file as string,
    publicCount: 'from lines where fd_status == "open" return count() in buckets [0, 1, 2, 3]',
    secretExists: 'from lines where fd_company == "x" return exists() as bool',
    sealedFilter: 'from lines where fd_description == "x" return exists() as bool',
  })),
  ...[
    ['result JSON', SERVICENOW_RESULT],
    ['records JSON', SERVICENOW_RECORDS_KEY],
    ['CSV', SERVICENOW_CSV],
  ].map(([format, file]) => ({
    desk: 'ServiceNow',
    schemaId: 'servicenow-incidents/1',
    format: format as string,
    file: file as string,
    publicCount: 'from lines where sn_has_assignee == 0 return count() in buckets [0, 1, 2, 3]',
    secretExists: 'from lines where sn_group == "x" return exists() as bool',
    sealedFilter: 'from lines where sn_short_description == "x" return exists() as bool',
  })),
];

const probe = (id: string, text: string, schemaId: string): Probe => ({ id, text, schemaId, sender: PARTNER, sig: 'sig' });
const account = (scope: string, budget: number): LedgerAccount => ({ partner: PARTNER, scope, budgetBits: budget, spentBits: 0, entries: [] });
const fresh = (): Accounts => ({ ticket: account(SCOPE, 16), relationship: account('relationship', 64) });

function bridge() {
  const calls: { name: string; request: unknown }[] = [];
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'ledger.get') {
      const scope = (request as { scope: string }).scope;
      return Promise.resolve((scope === 'relationship' ? fresh().relationship : fresh().ticket) as never);
    }
    return Promise.resolve({ ok: true } as never);
  };
  return { invoke, calls };
}

const item = (p: Probe): InboxItem => {
  const schema = SCHEMAS[p.schemaId];
  if (schema === undefined) throw new Error(`no schema ${p.schemaId}`);
  return { probe: p, decision: decide(p, schema, fresh(), () => true) };
};
const blobOf = (text: string): Blob => Object.assign(new Blob([text]), { name: 'export' });
const answers = (calls: { name: string; request: unknown }[]) => calls.filter((c) => c.name === 'gate.recordAnswer' && !('withhold' in (c.request as object)));

async function open(c: Case, text = c.file) {
  const b = bridge();
  const engine = createEngine({ invoke: b.invoke, evaluator: evaluatorFromTransport(createRowHost()), autoTick: false, now: () => 0, wait: () => Promise.resolve() });
  const file = await engine.loadFile(blobOf(text), c.schemaId, {});
  return { engine, file, ...b };
}

describe.each(CASES)('$desk export ($format) through the engine', (c) => {
  it('loads, and shows only counts: records, Secret values, Sealed values', async () => {
    const { file } = await open(c);
    expect(file.summary.records).toBeGreaterThan(0);
    expect(file.summary.secretValues).toBeGreaterThan(0);
    expect(file.summary.sealedValues).toBeGreaterThan(0);
    expect(JSON.stringify(file.summary)).not.toContain(SECRET_MARK);
  });

  it('answers a Public count for free and a Secret exists() at one bit, with bounded values only', async () => {
    const { engine, calls } = await open(c);
    const pub = item(probe('p1', c.publicCount, c.schemaId));
    const sec = item(probe('p2', c.secretExists, c.schemaId));
    expect(pub.decision).toEqual({ kind: 'release', costBits: 0 });
    expect(sec.decision).toEqual({ kind: 'release', costBits: 1 });
    engine.submit(pub, SCOPE);
    engine.submit(sec, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    const given = answers(calls).map((a) => a.request as { probeId: string; value: unknown });
    expect(given.map((g) => g.probeId).sort()).toEqual(['p1', 'p2']);
    expect(typeof given.find((g) => g.probeId === 'p1')?.value).toBe('number');
    expect(typeof given.find((g) => g.probeId === 'p2')?.value).toBe('boolean');
  });

  it('I-1: no request to the backend holds any free text, name or id from the export', async () => {
    const { engine, calls } = await open(c);
    engine.submit(item(probe('p1', c.publicCount, c.schemaId)), SCOPE);
    engine.submit(item(probe('p2', c.secretExists, c.schemaId)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(JSON.stringify(calls)).not.toContain(SECRET_MARK);
  });

  it('does not run a probe whose filter names a Sealed field: the gate refused it', async () => {
    const { engine, calls } = await open(c);
    const refused = item(probe('p3', c.sealedFilter, c.schemaId));
    expect(refused.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    engine.submit(refused, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)).toHaveLength(0);
  });

  it('refuses a file that is not this desk\'s export, with a message that quotes nothing from it', async () => {
    const b = bridge();
    const engine = createEngine({ invoke: b.invoke, evaluator: evaluatorFromTransport(createRowHost()), autoTick: false, now: () => 0, wait: () => Promise.resolve() });
    const failure = await engine.loadFile(blobOf(`${SECRET_MARK} not an export`), c.schemaId, {}).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain(SECRET_MARK);
    expect(JSON.stringify(b.calls)).not.toContain(SECRET_MARK);
  });
});
