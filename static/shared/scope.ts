// Ledger scope strings (technical-doc §3.4). Kept apart from bridge.ts so tests can import them without Forge.

/** The scope string for a ticket account, e.g. `ticket:ACME-12`. */
export const ticketScope = (key: string): string => `ticket:${key}`;

/** The scope string of the per-partner relationship account (D-32). */
export const RELATIONSHIP_SCOPE = 'relationship';

/**
 * Whether a typed ticket key can name a ticket scope. Mirrors the backend's scope rule (src/state/keys.ts), which stays
 * the authority: this only stops the screens asking the backend about half-typed keys such as `ACME-`.
 */
export const isIssueKey = (key: string): boolean => /^[A-Za-z][A-Za-z0-9_]{0,15}-[0-9]{1,9}$/.test(key);
