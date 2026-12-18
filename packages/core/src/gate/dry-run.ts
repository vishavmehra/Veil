// Dry run (roadmap §2.2 #4): what the gate would do with sample questions under a draft policy, before it is saved.
// It calls the gate's own `decide` and the ledger's own `charge`, so it cannot disagree with the real gate. Inputs are
// question text, the schema in force and a budget: no file, no record, no clock (I-1, I-2, P-8). Nothing is stored.
import { DEFAULT_RELATIONSHIP_BUDGET_BITS } from '../config';
import { charge, type Accounts } from '../ledger/ledger';
import type { Schema } from '../types/labels';
import type { GateDecision } from '../types/probe';
import { decide } from './decide';

export interface DryRunQuestion {
  id: string;
  text: string;
}

export interface DryRunRow {
  id: string;
  text: string;
  decision: GateDecision;
  /** Bits spent on the ticket once this question has been decided. */
  spentAfter: number;
}

export interface DryRunResult {
  rows: DryRunRow[];
  releasedCount: number;
  spentBits: number;
  budgetBits: number;
}

// An invented partner and ticket: `decide` insists both accounts and the sender are the same partner.
const PARTNER = 'dry-run';

/**
 * Decides each question in order against `schema`, charging a released one before the next, as the real ledger does
 * (P-6, no refunds). The ticket starts with nothing spent; the relationship account is the default one, which a
 * ticket budget (at most MAX_TICKET_BUDGET_BITS) cannot outrun. The signature step is skipped: there is no signer.
 */
export function dryRun(questions: readonly DryRunQuestion[], schema: Schema, budgetBits: number): DryRunResult {
  let accounts: Accounts = {
    ticket: { partner: PARTNER, scope: 'ticket:dry-run', budgetBits, spentBits: 0, entries: [] },
    relationship: {
      partner: PARTNER,
      scope: 'relationship',
      budgetBits: DEFAULT_RELATIONSHIP_BUDGET_BITS,
      spentBits: 0,
      entries: [],
    },
  };
  const rows: DryRunRow[] = [];
  for (const q of questions) {
    const probe = { id: q.id, text: q.text, schemaId: schema.id, sender: PARTNER, sig: '' };
    const decision = decide(probe, schema, accounts, () => true);
    if (decision.kind === 'release') accounts = charge(accounts, decision.costBits, q.id, '').accounts;
    rows.push({ id: q.id, text: q.text, decision, spentAfter: accounts.ticket.spentBits });
  }
  return {
    rows,
    releasedCount: rows.filter((r) => r.decision.kind === 'release').length,
    spentBits: accounts.ticket.spentBits,
    budgetBits,
  };
}
