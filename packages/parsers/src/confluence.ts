// Confluence pages to rows (P2 Agent Gate; the seam only, nothing reads Confluence until the manifest scope is approved).
// Same rules as `jira.ts`: browser only, every value through `coerceRow`.
import type { RecordRow, Schema } from '../../core/src/types/labels';
import { FileFormatError, coerceRow } from './rows';
import { ageBucket, byAge, entryOf, isObject, parseTime, readSnapshot, textOf } from './tracker-rows';

const SEP = '\u001f';
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

function hasParent(page: Readonly<Record<string, unknown>>): number | undefined {
  if (!('parentId' in page)) return undefined;
  return page['parentId'] === null ? 0 : idOf(page['parentId']) === undefined ? undefined : 1;
}

function rowOf(schema: Schema, page: Readonly<Record<string, unknown>>, now: number): RecordRow {
  const version = isObject(page['version']) ? page['version'] : {};
  const labels = Array.isArray(page['labels'])
    ? page['labels'].map((l) => (isObject(l) ? l['name'] : l)).filter((l): l is string => typeof l === 'string')
    : [];
  return coerceRow(
    {
      content_type: entryOf(schema.dictionaries['content_types'], page['type']),
      state: entryOf(schema.dictionaries['states'], page['status']),
      page_age: ageBucket(now, page['createdAt']),
      edit_age: ageBucket(now, version['createdAt']),
      version_count: typeof version['number'] === 'number' ? version['number'] : undefined,
      has_parent: hasParent(page),
      space: idOf(page['spaceId']),
      author: idOf(page['authorId']) ?? idOf(version['authorId']),
      title: typeof page['title'] === 'string' ? page['title'] : undefined,
      body: textOf(page['body']),
      page_labels: labels.length === 0 ? undefined : labels.join(SEP),
    },
    schema,
  );
}

/**
 * Parse a snapshot of Confluence pages (`{ v: 1, fetchedAt, pages: [...] }`, each as the v2 pages API returns it, with
 * `type` set by the fetcher) into rows, oldest first. The page field names (`createdAt`, `version`, `spaceId`, `authorId`,
 * `parentId`) match the Atlassian OpenAPI spec read on 2026-12-18. VERIFY IN FORGE: not seen on a live site.
 */
export function parseConfluencePages(text: string, schema: Schema): RecordRow[] {
  if (!schema.id.startsWith('confluence-pages/')) throw new FileFormatError('Confluence pages need a confluence-pages schema');
  const snapshot = readSnapshot(text, 'pages');
  const found = snapshot.items.flatMap((page) =>
    isObject(page) ? [{ row: rowOf(schema, page, snapshot.fetchedAt), created: parseTime(page['createdAt']), id: Number(page['id']) }] : [],
  );
  return byAge(found).map((x) => x.row);
}
