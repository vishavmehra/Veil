// P2 Agent Gate over Confluence through the browser engine: pages are read with the Confluence reader, loaded in this page,
// a probe about them is answered here, and only the bounded value goes to the backend (I-1). The row host runs in-process;
// the Worker is only a transport.
import { describe, expect, it } from 'vitest';
import { CONFLUENCE_PAGES_SCHEMA, decide, TICK_MS } from '@veil/core';
import type { Accounts, InboxItem, LedgerAccount, Probe } from '@veil/core';
import { readSourceSnapshot, snapshotName } from '../../static/shared/agent-gate-source';
import type { Invoke } from '../../static/shared/bridge';
import { createEngine, evaluatorFromTransport } from '../../static/shared/engine';
import { createRowHost } from '../../static/shared/engine.kernel';
import type { TrackerRequest } from '../../static/shared/jira-source';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SCOPE = 'ticket:AGENT-1';
const SENTINEL = 'VEILMARK-page-body-4c7e';
const NOW = Date.UTC(2026, 11, 18);

const page = (n: number, status: string, space: string, author: string) => ({
  id: String(100 + n),
  status,
  title: `${SENTINEL} title ${n}`,
  spaceId: space,
  parentId: n % 2 === 0 ? `${99 + n}` : null,
  authorId: `${SENTINEL}-acct-${author}`,
  createdAt: '2026-12-10T00:00:00.000Z',
  version: { number: 3, createdAt: '2026-12-16T00:00:00.000Z', authorId: `${SENTINEL}-acct-${author}` },
  body: { storage: { value: `<p>${SENTINEL} body ${n}</p>`, representation: 'storage' } },
});

const PAGES = [
  page(1, 'current', '1001', 'a'),
  page(2, 'archived', '1001', 'a'),
  page(3, 'current', '1002', 'b'),
  page(4, 'archived', '1002', 'b'),
  page(5, 'current', '1002', 'c'),
];

/** A fake Confluence: one page of results, no next link. The paths it was asked for are kept. */
function fakeConfluence() {
  const paths: string[] = [];
  const request: TrackerRequest = (path) => {
    paths.push(path);
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ results: PAGES, _links: {} }) });
  };
  const jira: TrackerRequest = () => Promise.reject(new Error('Jira must not be asked'));
  return { request, jira, paths };
}

const PUBLIC_COUNT = 'from lines where state == "archived" return count() in buckets [0, 1, 2, 3, 10]'; // Public, 0 bits
const SECRET_EXISTS = 'from lines where space == "x" return exists() as bool'; // Secret, 1 bit
const SEALED_PICK = 'from lines where title == "x" return exists() as bool'; // Sealed field in a filter: refused at the gate

const probe = (id: string, text: string): Probe => ({ id, text, schemaId: 'confluence-pages/1', sender: PARTNER, sig: 'sig' });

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

const item = (p: Probe): InboxItem => ({ probe: p, decision: decide(p, CONFLUENCE_PAGES_SCHEMA, fresh(), () => true) });

/** What the tab does on "Read the pages": ask Confluence, make the snapshot a file, load it into this source's engine. */
async function open(space = '') {
  const b = bridge();
  const site = fakeConfluence();
  const engine = createEngine({
    invoke: b.invoke,
    evaluator: evaluatorFromTransport(createRowHost()),
    autoTick: false,
    now: () => 0,
    wait: () => Promise.resolve(),
  });
  const snapshot = await readSourceSnapshot('confluence', { anchor: 'AGENT-1', space, now: () => NOW, jira: site.jira, confluence: site.request });
  const blob = Object.assign(new Blob([snapshot.text]), { name: snapshotName('confluence', 'AGENT-1', space) });
  const file = await engine.loadFile(blob, 'confluence-pages/1', {});
  return { engine, file, snapshot, site, ...b };
}

const answers = (calls: { name: string; request: unknown }[]) =>
  calls.filter((c) => c.name === 'gate.recordAnswer' && !('withhold' in (c.request as object)));

describe('Agent Gate over Confluence: the engine reads a pages snapshot and answers about it', () => {
  it('reads the pages with the Confluence reader only, then shows counts: records, Secret values, Sealed values', async () => {
    const { file, site, snapshot } = await open();
    expect(snapshot).toMatchObject({ read: 5, truncated: false });
    expect(site.paths).toHaveLength(1);
    expect(site.paths[0]).toMatch(/^\/wiki\/api\/v2\/pages\?/);
    expect(file.summary.records).toBe(5);
    expect(file.summary.secretValues).toBeGreaterThan(0); // the spaces and the authors
    expect(file.summary.sealedValues).toBeGreaterThan(0); // the titles
    expect(JSON.stringify(file.summary)).not.toContain(SENTINEL);
  });

  it('answers a Public count about pages for free: two are archived', async () => {
    const { engine, calls } = await open();
    const q = item(probe('p1', PUBLIC_COUNT));
    expect(q.decision).toEqual({ kind: 'release', costBits: 0 });
    engine.submit(q, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)[0]?.request).toMatchObject({ probeId: 'p1', value: 2 }); // bucket index of 2 in [0,1,2,3,10]
  });

  it('answers a Secret exists() about spaces with one bit charged, and the value is a boolean', async () => {
    const { engine, calls } = await open();
    const q = item(probe('p2', SECRET_EXISTS));
    expect(q.decision).toEqual({ kind: 'release', costBits: 1 });
    engine.submit(q, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)[0]?.request).toMatchObject({ probeId: 'p2', value: false });
    expect(engine.statusOf('p2')?.costBits).toBe(1);
  });

  it('never evaluates a Sealed pick: the gate refused it, and the engine does not run what the gate refused', async () => {
    const { engine, calls } = await open();
    const refused = item(probe('p3', SEALED_PICK));
    expect(refused.decision).toMatchObject({ kind: 'refuse', rule: 'sealed-dependency' });
    engine.submit(refused, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)).toHaveLength(0);
  });

  it('I-1: no request to the backend holds a title, a page body, an account id or any page text', async () => {
    const { engine, calls } = await open();
    for (const [id, text] of [['p1', PUBLIC_COUNT], ['p2', SECRET_EXISTS]] as const) engine.submit(item(probe(id, text)), SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    const wire = JSON.stringify(calls);
    expect(wire).not.toContain(SENTINEL);
    for (const c of answers(calls)) expect(['boolean', 'number']).toContain(typeof (c.request as { value: unknown }).value);
  });

  it('a Jira probe is not answered from pages: the engine holds one schema, and withholds a question typed against another', async () => {
    const { engine, calls } = await open();
    const jiraProbe: Probe = { ...probe('p4', 'from lines where status == "in_progress" return count() in buckets [0, 1, 2, 3, 10]'), schemaId: 'jira-issues/1' };
    engine.submit({ probe: jiraProbe, decision: { kind: 'release', costBits: 0 } }, SCOPE);
    await engine.settled();
    await engine.tick(TICK_MS);
    expect(answers(calls)).toHaveLength(0);
  });

  it('asks for the space only when one is given, and names the snapshot after the ticket and the space', async () => {
    const all = await open();
    expect(all.site.paths[0]).not.toContain('space-id');
    expect(all.file.name).toBe('AGENT-1.confluence.json');
    const one = await open('1002');
    expect(one.site.paths[0]).toContain('space-id=1002');
    expect(one.file.name).toBe('AGENT-1.confluence.1002.json');
  });
});
