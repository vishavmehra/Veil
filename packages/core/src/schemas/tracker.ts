// Shared parts of the tracker schemas (P2 Agent Gate, docs/plans/p2-agent-gate.md). Pure data.

/**
 * The Public age vocabulary: `week` is at most TRACKER_AGE_DAYS[0] days old, then month, quarter, year, and `older`.
 * `other` (index 0) is a record whose date could not be read. Edges live in config.ts and are a guarantee value:
 * finer edges would let a counterparty separate single records by age without being charged.
 */
export const AGE_DICTIONARY: readonly string[] = ['other', 'week', 'month', 'quarter', 'year', 'older'];

/**
 * Schemas whose records come from the data owner's own tracker, read by the owner's browser, not from a dropped file.
 * The file portal does not offer them; the Agent Gate tab offers only these.
 */
export const TRACKER_SCHEMA_IDS: readonly string[] = ['jira-issues/1', 'confluence-pages/1'];
