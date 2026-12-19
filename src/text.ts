// The one place the backend turns copy into sentences (CLAUDE.md §4.2, technical-doc §2: every user-facing string
// lives in `static/shared/copy.ts`). The backend writes few of them (today: the Jira comment on a verified bound), and
// it reads them from the same table the panels use, so claims are reviewed in one file and cannot drift between two.
// `copy.ts` has no imports, so loading it here pulls in nothing from the browser.
import type { BoundCircuit } from '@veil/core';
import { t, type CopyId } from '../static/shared/copy';

// P1 item 3: a date says what its own circuit proves. The proof names its circuit by key id (`circuitOfId` in store/vkey.ts);
// 'parallel' is the weaker statement, so it is what a caller gets when it does not say.
const COMMENT: Record<BoundCircuit, { plain: CopyId; changed: CopyId }> = {
  parallel: { plain: 'tx.bound.comment', changed: 'tx.bound.comment.changed' },
  staffed: { plain: 'tx.bound.comment.staffed', changed: 'tx.bound.comment.changed.staffed' },
};

// Two hops: when a sub-supplier's date rode along, one more sentence says so and says what is not checked.
const withSub = (text: string, subDays: number | undefined): string =>
  subDays === undefined ? text : `${text} ${t('tx.bound.comment.upstream', { u: subDays })}`;

/** The comment left on the customer's linked issue when a supplier's bound has been verified; `asOf` is the plan's day (YYYY-MM-DD). */
export const boundComment = (boundDays: number, asOf: string, subDays?: number, circuit: BoundCircuit = 'parallel'): string =>
  withSub(t(COMMENT[circuit].plain, { b: boundDays, d: asOf }), subDays);

/** The same, when the verified step differs from the one the customer held before (B8: the linked issue is flagged). */
export const boundChangedComment = (
  boundDays: number,
  was: number,
  asOf: string,
  subDays?: number,
  circuit: BoundCircuit = 'parallel',
): string => withSub(t(COMMENT[circuit].changed, { b: boundDays, old: was, d: asOf }), subDays);

// Partner query tools (task p1-rovo-mcp). Approved statements are reused as they are; only two sentences are new.
export const mcpCheckNote = (): string => t('tx.mcp.check.note');
/** How a send picked its partner (D-249): named by the agent, the only real partner, or the guided demo's own supplier. */
export type PartnerChoice = 'named' | 'only-partner' | 'guided-demo';
const SENT_TO: Record<PartnerChoice, CopyId> = {
  named: 'tx.mcp.send.to.named',
  'only-partner': 'tx.mcp.send.to.only',
  'guided-demo': 'tx.mcp.send.to.demo',
};
export const mcpSendNote = (chosen: PartnerChoice, partner: string): string =>
  `${t(SENT_TO[chosen], { partner })} ${t('tx.mcp.send.note')}`;
export const mcpSendCrossed = (): string => t('tx.mcp.send.crossed');
export const mcpDemoPartnerName = (): string => t('tx.demo.loopback.name');
export const mcpAnswersNotes = (): string[] => [t('gs.limit.answers'), t('gs.limit.model')];
export const mcpDatesNotes = (): string[] => [t('gs.limit.bound'), t('gs.limit.parallel'), t('gs.limit.setup')];
export const mcpNoDates = (): string => t('tx.bound.received.none');

/** The comment left on the customer's linked issue when the supplier's log records the milestone's completion; `day` is YYYY-MM-DD. */
export const completionComment = (day: string): string => t('tx.completion.comment', { d: day });

/** The note left on the supplier's own milestone issue when the daily check finds the sent date no longer holds. No partner, no date. */
export const refreshDueNote = (): string => t('tx.bound.supplier.note');

// What the graph object says (`graph.bound.*` in copy.ts). The object is visible to everyone in the workspace, so the
// sentence is the issue comment's own plus one line about who sent it; nothing is added from the plan.
const PLAIN_NAME = /^[\p{L}\p{N} .,&'_-]{1,60}$/u;

/** The supplier's name when it is plain text of a sane length, else a short id: remote text does not reach the graph unchecked. */
const supplierLabel = (id: string, name: string): string => {
  const n = name.trim();
  return PLAIN_NAME.test(n) ? n : `${id.slice(0, 8)}…`;
};

export const graphBoundName = (issueKey: string, boundDays: number): string =>
  t('graph.bound.name', { issue: issueKey, b: boundDays });

export const graphBoundText = (
  boundDays: number,
  asOf: string,
  supplier: { id: string; name: string; fingerprint: string },
  milestoneRef: string,
  circuit: BoundCircuit = 'parallel',
): string =>
  `${boundComment(boundDays, asOf, undefined, circuit)} ${t('graph.bound.supplier', {
    partner: supplierLabel(supplier.id, supplier.name),
    fp: supplier.fingerprint,
    ref: milestoneRef,
  })}`;
