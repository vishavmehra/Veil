// technical-doc §3.4: Ledger.
import type { OrgId } from './partner';

/** technical-doc §3.4 */
export interface LedgerAccount {
  partner: OrgId;
  scope: string; // "ticket:ACME-12" or "relationship"
  budgetBits: number;
  spentBits: number;
  entries: LedgerEntry[]; // stored separately by index; see §7.2
}

/** technical-doc §3.4 */
export interface LedgerEntry {
  n: number;
  at: string; // ISO timestamp (set by the backend adapter, not by core)
  kind:
    | 'probe' | 'bound' | 'disclosure' | 'budget-change' | 'refusal'
    // Least-disclosure request (owner approval 2026-12-18): the data owner asked for a cheaper form of a question. 0 bits.
    | 'cheaper-request';
  ref: string; // probeId or proofId
  costBits: number; // 0 for refusals and public probes
  spentAfter: number;
}
