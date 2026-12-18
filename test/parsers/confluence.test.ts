// P2 Agent Gate, Confluence seam: pages in the shape of the v2 pages API become schema-valid rows. Nothing reads
// Confluence yet; this pins the parser so the owner's approval of the scope turns on a tested path.
import { describe, expect, it } from 'vitest';
import { lookupField } from '../../packages/core/src/gate/schema';
import { CONFLUENCE_PAGES_SCHEMA, JIRA_ISSUES_SCHEMA } from '../../packages/core/src/schemas';
import { FileFormatError, parseConfluencePages } from '../../packages/parsers/src';

const FETCHED = '2026-12-18T00:00:00.000Z';
const DAY = 86_400_000;
const ago = (days: number): string => new Date(Date.parse(FETCHED) - days * DAY).toISOString();

const page = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: '100',
  type: 'page',
  status: 'current',
  title: 'Q4 acquisition plan',
  spaceId: 'S1',
  parentId: '99',
  authorId: 'acc-1',
  createdAt: ago(10),
  version: { number: 4, createdAt: ago(2), authorId: 'acc-2' },
  ...over,
});
const text = (pages: unknown[]): string => JSON.stringify({ v: 1, fetchedAt: FETCHED, pages });
const rows = (pages: unknown[]) => parseConfluencePages(text(pages), CONFLUENCE_PAGES_SCHEMA);

describe('parseConfluencePages', () => {
  it('reads Public structure into dictionary and age fields', () => {
    expect(rows([page()])[0]).toMatchObject({
      content_type: 'page',
      state: 'current',
      page_age: 'month',
      edit_age: 'week',
      version_count: 4,
      has_parent: 1,
    });
  });

  it('files an unlisted type or state under "other" and reads a missing parent as 0', () => {
    expect(rows([page({ type: 'whiteboard', status: 'trashed', parentId: null })])[0]).toMatchObject({
      content_type: 'other',
      state: 'other',
      has_parent: 0,
    });
  });

  it('keeps space and author as Secret opaque values, and title, body, labels as Sealed text', () => {
    const row = rows([page({ body: { storage: { value: '<p>secret plan</p>' } }, labels: [{ name: 'finance' }, 'q4'] })])[0];
    expect(row).toMatchObject({ space: 'S1', author: 'acc-1', title: 'Q4 acquisition plan', page_labels: 'finance\u001fq4' });
    expect(String(row?.body)).toContain('secret plan');
    for (const key of Object.keys(row ?? {})) expect(lookupField(CONFLUENCE_PAGES_SCHEMA, key), key).toBeDefined();
  });

  it('takes the author from the version when the page has none', () => {
    expect(rows([page({ authorId: undefined })])[0]?.author).toBe('acc-2');
  });

  it('orders oldest first and never lets text into a dictionary field', () => {
    const out = rows([page({ id: '2', createdAt: ago(1), title: 'b' }), page({ id: '1', createdAt: ago(500), title: 'a', status: 'DROP TABLE' })]);
    expect(out.map((r) => r.title)).toEqual(['a', 'b']);
    expect(out[0]).toMatchObject({ state: 'other', page_age: 'older' });
  });

  it('refuses a snapshot of the wrong shape and a schema that is not a Confluence one, with fixed messages', () => {
    expect(() => parseConfluencePages('{"secret": "token-123"', CONFLUENCE_PAGES_SCHEMA)).toThrow(FileFormatError);
    expect(() => parseConfluencePages('{"v":1,"fetchedAt":"2026-12-18T00:00:00Z","issues":[]}', CONFLUENCE_PAGES_SCHEMA)).toThrow(FileFormatError);
    expect(() => parseConfluencePages(text([]), JIRA_ISSUES_SCHEMA)).toThrow(FileFormatError);
    try {
      parseConfluencePages('{"secret": "token-123"', CONFLUENCE_PAGES_SCHEMA);
    } catch (e) {
      expect((e as Error).message).not.toContain('token-123');
    }
  });
});
