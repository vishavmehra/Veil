// The two places the Agent Gate tab can answer questions from, and the words each one uses. Pure data, no Forge import, so a
// test can read it and the Jira-only path of the tab does not need anything here but the strings.
import type { InboxItem } from '@veil/core';
import { fetchPageSnapshot } from './confluence-source';
import type { CopyId } from './copy';
import { fetchIssueSnapshot } from './jira-source';
import type { IssueSnapshot, TrackerRequest } from './jira-source';

export type SourceId = 'jira' | 'confluence';

export const SOURCE_IDS = ['jira', 'confluence'] as const satisfies readonly SourceId[];

interface SourceDef {
  /** The schema the questions are typed against. Tracker schemas share `lines` as their record source, so this tells them apart. */
  readonly schemaId: string;
  readonly pick: CopyId;
  readonly title: CopyId;
  readonly promise: CopyId;
  readonly anchorTitle: CopyId;
  readonly anchorLabel: CopyId;
  readonly anchorNote: CopyId;
  readonly read: CopyId;
  readonly reading: CopyId;
  readonly summary: CopyId;
  readonly truncated: CopyId;
  readonly waiting: CopyId;
  readonly denied: CopyId;
  readonly failed: CopyId;
  readonly tooLarge: CopyId;
  readonly labels: CopyId;
  readonly needsRead: CopyId;
}

export const SOURCES = {
  jira: {
    schemaId: 'jira-issues/1',
    pick: 'tx.ag.source.jira',
    title: 'tx.ag.title',
    promise: 'tx.ag.promise',
    anchorTitle: 'tx.ag.anchor.title',
    anchorLabel: 'tx.ag.anchor.label',
    anchorNote: 'tx.ag.anchor.note',
    read: 'tx.ag.read',
    reading: 'tx.ag.reading',
    summary: 'tx.ag.read.summary',
    truncated: 'tx.ag.read.truncated',
    waiting: 'tx.ag.read.waiting',
    denied: 'tx.ag.read.denied',
    failed: 'tx.ag.read.failed',
    tooLarge: 'tx.ag.read.toolarge',
    labels: 'tx.ag.labels',
    needsRead: 'tx.ag.inbox.needs-issues',
  },
  confluence: {
    schemaId: 'confluence-pages/1',
    pick: 'tx.ag.source.confluence',
    title: 'tx.ag.cf.title',
    promise: 'tx.ag.cf.promise',
    anchorTitle: 'tx.ag.cf.anchor.title',
    anchorLabel: 'tx.ag.cf.anchor.label',
    anchorNote: 'tx.ag.cf.anchor.note',
    read: 'tx.ag.cf.read',
    reading: 'tx.ag.cf.reading',
    summary: 'tx.ag.cf.read.summary',
    truncated: 'tx.ag.cf.read.truncated',
    waiting: 'tx.ag.cf.read.waiting',
    denied: 'tx.ag.cf.read.denied',
    failed: 'tx.ag.cf.read.failed',
    tooLarge: 'tx.ag.cf.read.toolarge',
    labels: 'tx.ag.cf.labels',
    needsRead: 'tx.ag.cf.inbox.needs-pages',
  },
} as const satisfies Record<SourceId, SourceDef>;

/**
 * The questions of this ticket that belong to one source. A ticket can hold questions for both (the budget is the ticket's),
 * but each is answered from its own data, so a question typed against the other schema is not listed here: approving it from
 * the wrong list would make the engine withhold it.
 */
export const itemsFor = (items: readonly InboxItem[], schemaId: string): InboxItem[] => items.filter((i) => i.probe.schemaId === schemaId);

export interface ReadArgs {
  /** The issue key that carries the session. Jira reads its project; Confluence uses it only for the budget, never for the query. */
  readonly anchor: string;
  /** Confluence only: a space ID, or '' for every page the person can see. */
  readonly space: string;
  readonly now: () => number;
  /** The two ways to ask the host, as the signed-in person. Only the one the source names is called. */
  readonly jira: TrackerRequest;
  readonly confluence: TrackerRequest;
}

/** Read what the source's questions are answered from: one snapshot, which stays in this browser. */
export function readSourceSnapshot(source: SourceId, args: ReadArgs): Promise<IssueSnapshot> {
  return source === 'jira'
    ? fetchIssueSnapshot(args.jira, args.anchor, args.now)
    : fetchPageSnapshot(args.confluence, args.now, args.space === '' ? undefined : args.space);
}

/**
 * The name a snapshot is loaded under. The tab compares it with what is typed now, so rows read for one ticket (or space) are
 * never used to answer for another: change the key and the page asks for a new read.
 */
export const snapshotName = (source: SourceId, anchor: string, space: string): string =>
  `${anchor}.${source}${space === '' ? '' : `.${space}`}.json`;
