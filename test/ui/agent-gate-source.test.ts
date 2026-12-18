// P2 Agent Gate: the two sources the tab can answer from. Which words and which schema each uses, which reader it calls
// (and never the other one), which questions it lists, and when rows count as read for the ticket on screen.
import { describe, expect, it, vi } from 'vitest';
import { SCHEMAS } from '@veil/core';
import type { InboxItem } from '@veil/core';
import { itemsFor, readSourceSnapshot, snapshotName, SOURCE_IDS, SOURCES } from '../../static/shared/agent-gate-source';
import type { ReadArgs } from '../../static/shared/agent-gate-source';
import { COPY } from '../../static/shared/copy';
import type { TrackerRequest } from '../../static/shared/jira-source';

const NOW = Date.UTC(2026, 11, 18);
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

function args(over: Partial<ReadArgs> = {}) {
  const jira = vi.fn<TrackerRequest>(() => ok({ issues: [], isLast: true }));
  const confluence = vi.fn<TrackerRequest>(() => ok({ results: [], _links: {} }));
  return { jira, confluence, args: { anchor: 'AGENT-1', space: '', now: () => NOW, jira, confluence, ...over } satisfies ReadArgs };
}

describe('SOURCES', () => {
  it('has a source per id, each with a registered schema of its own', () => {
    expect(SOURCE_IDS).toEqual(['jira', 'confluence']);
    const ids = SOURCE_IDS.map((id) => SOURCES[id].schemaId);
    expect(ids).toEqual(['jira-issues/1', 'confluence-pages/1']);
    for (const id of ids) expect(Object.hasOwn(SCHEMAS, id), id).toBe(true);
  });

  it('names only copy that exists, and no two sources share the words that describe the data', () => {
    for (const id of SOURCE_IDS) for (const copyId of Object.values(SOURCES[id])) {
      if (copyId.includes('/')) continue; // the schema id
      expect(Object.hasOwn(COPY, copyId), copyId).toBe(true);
    }
    for (const key of ['title', 'promise', 'read', 'summary', 'labels', 'denied', 'needsRead'] as const) {
      expect(SOURCES.jira[key], key).not.toBe(SOURCES.confluence[key]);
    }
  });
});

describe('readSourceSnapshot', () => {
  it('reads Jira for the Jira source and never asks Confluence', async () => {
    const a = args();
    await readSourceSnapshot('jira', a.args);
    expect(a.jira).toHaveBeenCalledTimes(1);
    expect(a.confluence).not.toHaveBeenCalled();
    expect(String(a.jira.mock.calls[0]?.[0])).toContain('/rest/api/3/search/jql');
  });

  it('reads Confluence for the Confluence source, never asks Jira, and uses the ticket key for nothing in the query', async () => {
    const a = args({ anchor: 'SECRETPROJ-9' });
    await readSourceSnapshot('confluence', a.args);
    expect(a.confluence).toHaveBeenCalledTimes(1);
    expect(a.jira).not.toHaveBeenCalled();
    const path = String(a.confluence.mock.calls[0]?.[0]);
    expect(path).toMatch(/^\/wiki\/api\/v2\/pages\?/);
    expect(path).not.toContain('SECRETPROJ');
    expect(path).not.toContain('space-id');
  });

  it('passes the space to Confluence, and the space means nothing to Jira', async () => {
    const c = args({ space: '777' });
    await readSourceSnapshot('confluence', c.args);
    expect(String(c.confluence.mock.calls[0]?.[0])).toContain('space-id=777');
    const j = args({ space: '777' });
    await readSourceSnapshot('jira', j.args);
    expect(String(j.jira.mock.calls[0]?.[0])).not.toContain('777');
  });
});

describe('itemsFor', () => {
  const entry = (id: string, schemaId: string): InboxItem => ({
    probe: { id, text: 'from lines return exists() as bool', schemaId, sender: 'a'.repeat(32), sig: 'sig' },
    decision: { kind: 'release', costBits: 0 },
  });

  it('lists only the questions typed against this source, in order, so approving one never withholds another source\'s', () => {
    const items = [entry('1', 'jira-issues/1'), entry('2', 'confluence-pages/1'), entry('3', 'har/1'), entry('4', 'confluence-pages/1')];
    expect(itemsFor(items, 'confluence-pages/1').map((i) => i.probe.id)).toEqual(['2', '4']);
    expect(itemsFor(items, 'jira-issues/1').map((i) => i.probe.id)).toEqual(['1']);
    expect(itemsFor([], 'jira-issues/1')).toEqual([]);
  });
});

describe('snapshotName', () => {
  it('differs by source, ticket and space, so rows read for one are not taken for another', () => {
    const names = [
      snapshotName('jira', 'ACME-1', ''),
      snapshotName('jira', 'ACME-2', ''),
      snapshotName('confluence', 'ACME-1', ''),
      snapshotName('confluence', 'ACME-1', '42'),
      snapshotName('confluence', 'ACME-1', '43'),
    ];
    expect(new Set(names).size).toBe(names.length);
  });
});
