// Jira issue events become witness-log leaves (technical-doc §5.7, flow §6). A leaf holds ids and a salted digest of
// what changed, never the values: the log is shown to a partner, and a status name or an estimate is the supplier's own.
import { IDEMPOTENCY_TTL_MS, canonicalJson, type Leaf } from '@veil/core';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { K } from '../state/keys';
import { actorHashOf, appendToLog, digestOf } from '../resolvers/log';

interface ChangeItem {
  field?: unknown;
  fieldId?: unknown;
}

/**
 * VERIFY IN FORGE (U-04): the shape of the `avi:jira:created:issue` and `avi:jira:updated:issue` payloads that this
 * reads: `issue.id`, `changelog.id`, `changelog.items[].field`, `atlassianId`. A field that is not there yields no
 * leaf, never a guess.
 */
export interface IssueEvent {
  eventType?: unknown;
  issue?: { id?: unknown };
  changelog?: { id?: unknown; items?: ChangeItem[] };
  atlassianId?: unknown;
}

const asId = (v: unknown): string | undefined =>
  (typeof v === 'string' || typeof v === 'number') && /^[A-Za-z0-9_-]{1,40}$/.test(String(v))
    ? String(v)
    : undefined;

type Kind = Extract<Leaf['type'], 'issue.created' | 'issue.transitioned' | 'issue.estimate' | 'issue.link'>;

const KIND_OF_FIELD: Record<string, Kind> = {
  status: 'issue.transitioned',
  timeestimate: 'issue.estimate',
  timeoriginalestimate: 'issue.estimate',
  timespent: 'issue.estimate',
  timetracking: 'issue.estimate',
  link: 'issue.link',
};

export async function onIssueEvent(deps: Deps, event: IssueEvent): Promise<number> {
  const issueId = asId(event.issue?.id);
  if (issueId === undefined) return 0;
  const me = await siteIdentity(deps);
  const actor = actorHashOf(me.salt, typeof event.atlassianId === 'string' ? event.atlassianId : 'unknown');
  const created = typeof event.eventType === 'string' && event.eventType.endsWith(':created:issue');

  const changes = new Map<Kind, string[]>();
  if (created) changes.set('issue.created', []);
  for (const item of event.changelog?.items ?? []) {
    const name =
      typeof item.fieldId === 'string'
        ? item.fieldId
        : typeof item.field === 'string'
          ? item.field.toLowerCase()
          : '';
    const kind = KIND_OF_FIELD[name];
    if (kind !== undefined) changes.set(kind, [...(changes.get(kind) ?? []), name]);
  }

  const changelogId = asId(event.changelog?.id) ?? `${issueId}-${created ? 'created' : deps.now()}`;
  let appended = 0;
  for (const [kind, fields] of changes) {
    const sourceId = `${changelogId}:${kind}`;
    // Jira may deliver an event twice; one event, one leaf.
    if (
      !(await deps.store.createIfAbsent(K.sourceSeen(sourceId), 1, {
        ttlSeconds: Math.floor(IDEMPOTENCY_TTL_MS / 1000),
      }))
    )
      continue;
    await appendToLog(deps, {
      type: kind,
      subject: issueId,
      actorHash: actor,
      sourceAt: deps.now(),
      sourceId,
      digest: digestOf(`${me.salt}:${canonicalJson({ kind, fields })}`),
    });
    appended++;
  }
  deps.log('issue.event', { leaves: appended });
  return appended;
}
