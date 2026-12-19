// A verified bound as one Teamwork Graph object (roadmap P1 item 5, design-doc "Teamwork Graph objects: verified dates").
// The customer's site has just verified a supplier's bound. This is what it may also tell the Atlassian graph on that
// same site: the milestone reference, the step in working days, when it was verified, who the supplier is, and which
// of the customer's own issues it is about. All of that is already stated on the issue in the Jira comment.
//
// What the input type cannot carry is the point (I-1): there is no field for a task, an estimate, a salt, a commitment
// or a proof. Two sentences arrive already rendered from `static/shared/copy.ts`; this file adds no wording of its own.
//
// Shape: Teamwork Graph connector document object. Field names were read from developer.atlassian.com/platform/teamwork-graph/
// (see docs/plans/agent-notes/p1-teamwork-graph.md) and, since 2026-12-18, `src/store/graph.ts` hands this type to the
// package's own `SetObjectsRequest`, so the compiler checks it against `@forge/teamwork-graph`. VERIFY IN FORGE: no live
// site has accepted one yet. The adapter reports `rejected` objects, which is how a wrong value would show.
//
// Pure (P-8): time arrives as arguments, nothing is read from the world.
import { LADDER_DAYS } from '../config';
import type { OrgId } from '../types/partner';

/** Everything the object is made of. Nothing else can reach it. */
export interface VerifiedBoundFacts {
  /** The supplier's organisation id (32 lowercase hex). */
  partner: OrgId;
  /** The milestone as the proof names it: a decimal field element. */
  milestoneRef: string;
  /** The verified step, one rung of the ladder. */
  boundDays: number;
  /** The customer's own issue the bound was asked for. */
  issueKey: string;
  /** This site's address, as Jira reports it (`https://name.atlassian.net`). */
  siteUrl: string;
  /** Epoch ms on the customer's clock: when the proof verified. It orders updates, so a newer proof replaces an older. */
  verifiedAt: number;
  verifiedAtIso: string;
  /** Rendered copy: the object's name, and its text (the Jira comment's sentence plus the supplier line). */
  title: string;
  text: string;
}

export type GraphRefusal =
  'bad-partner' | 'bad-milestone' | 'bad-bound' | 'bad-issue' | 'bad-site-url' | 'bad-time' | 'bad-text';

/** The `atlassian:document` object `graph.setObjects` takes. Only these fields are ever set. */
export interface GraphDocument {
  schemaVersion: '1.0'; // VERIFY IN FORGE: the object-type pages show "2.0", the setObjects page shows "1.0"
  id: string;
  updateSequenceNumber: number;
  displayName: string;
  url: string;
  createdAt: string;
  lastUpdatedAt: string;
  /**
   * Visible to everyone in the workspace: the only principal the docs show that needs no user or group mapping.
   *
   * VERIFY IN FORGE (security review RV-11, follow-up 2026-12-18): this is wider than the people who can open the issue. The
   * object names the customer's issue key, the step, the supplier and the milestone, so a workspace user who cannot open
   * CUST-7 can learn that it has a verified date, from whom, and for how long. Read 2026-12-18 on developer.atlassian.com
   * (teamwork-graph/connector-reference/object-types-connectors/common-properties-and-shapes/): the principals listed are
   * USER, GROUP, ATLASSIAN_WORKSPACE and CONTAINER ("all users within the container", with no word on what a container is for
   * a Jira issue or project), and the `issueIdOrKeys` association is described as a reference only, not as a grant. No
   * principal that follows an issue's own audience is documented, so this stays as it is rather than guess one (a wrong
   * principal could hide the object from everyone, or still show it to everyone). The module is held and inert until an
   * administrator connects the app, so nothing is written today. Before it is wired: either find a principal on a live site
   * that follows the issue (try CONTAINER with a `containerKey` for the project), or drop the issue key from the name, the
   * url and the association (the objects then say less), and say at connect time that the date is visible to the workspace.
   */
  permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }];
  /**
   * `set` is a list of `{ associationType, values }` and `lastUpdatedAt` is required (common-shapes page, and the
   * `Associations` type of `@forge/teamwork-graph` 5.5.0, read 2026-12-18). One entry: the customer's own issue.
   */
  associations: { lastUpdatedAt: string; set: [{ associationType: 'issueIdOrKeys'; values: [string] }] };
  /**
   * `type.category` is required in practice although both the docs and the SDK mark it optional: on 2026-12-19 a live
   * `setObjects` without it failed with "Instantiation of [...AtlassianDocumentType] value failed for JSON property
   * category" (B-104). The value is the SDK's `DocumentCategory` spelling, which the package's own tests also use.
   * `mimeType` is documented and says what the content is.
   */
  'atlassian:document': {
    type: { category: 'DOCUMENT'; mimeType: 'text/plain' };
    content: { mimeType: 'text/plain'; text: string };
  };
}

export type GraphObjectResult = { ok: true; object: GraphDocument } | { ok: false; reason: GraphRefusal };

const ORG_RE = /^[0-9a-f]{32}$/;
const REF_RE = /^(0|[1-9][0-9]{0,79})$/;
const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,15}-[0-9]{1,9}$/;
const SITE_RE = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/; // host only: no user info, path, query or spaces
// Defensive caps: the docs state no limits. A bound's own sentences are far shorter.
const TITLE_MAX = 255;
const TEXT_MAX = 2000;

const textOk = (s: string, max: number): boolean => s.trim() !== '' && s.length <= max;

/** Builds the object, or says which input was not what the proof path produces. Same input, same object. */
export function verifiedBoundObject(f: VerifiedBoundFacts): GraphObjectResult {
  const no = (reason: GraphRefusal): GraphObjectResult => ({ ok: false, reason });
  if (!ORG_RE.test(f.partner)) return no('bad-partner');
  if (!REF_RE.test(f.milestoneRef)) return no('bad-milestone');
  if (!(LADDER_DAYS as readonly number[]).includes(f.boundDays)) return no('bad-bound');
  if (!ISSUE_KEY_RE.test(f.issueKey)) return no('bad-issue');
  const site = f.siteUrl.replace(/\/+$/, '');
  if (!SITE_RE.test(site)) return no('bad-site-url');
  if (!Number.isSafeInteger(f.verifiedAt) || f.verifiedAt < 0 || f.verifiedAtIso === '')
    return no('bad-time');
  if (!textOk(f.title, TITLE_MAX) || !textOk(f.text, TEXT_MAX)) return no('bad-text');
  return {
    ok: true,
    object: {
      schemaVersion: '1.0',
      id: `veil:bound:${f.partner}:${f.milestoneRef}`,
      updateSequenceNumber: f.verifiedAt,
      displayName: f.title,
      url: `${site}/browse/${f.issueKey}`,
      createdAt: f.verifiedAtIso,
      lastUpdatedAt: f.verifiedAtIso,
      permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
      associations: {
        lastUpdatedAt: f.verifiedAtIso,
        set: [{ associationType: 'issueIdOrKeys', values: [f.issueKey] }],
      },
      'atlassian:document': {
        type: { category: 'DOCUMENT', mimeType: 'text/plain' },
        content: { mimeType: 'text/plain', text: f.text },
      },
    },
  };
}
