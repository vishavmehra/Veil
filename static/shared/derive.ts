// "How was this question checked?" Runs the same parser, typer and release rule the gate runs, on probe text and a schema
// only. No file, no ledger. Used for the live feedback while writing a probe and for the Inspector's detail drawer.
import { DESK_SCHEMA_IDS, ProbeError, parseProbe, releaseRule, typeProbe } from '@veil/core';
import type { GateDecision, InboxItem, OrgId, RefusalRule, Schema, TypedProbe } from '@veil/core';
import { schemaFor } from './schema-for';
import type { LabelOverrides } from './schema-for';

export type Derivation =
  | { ok: true; typed: TypedProbe; schema: Schema; decision: GateDecision }
  | { ok: false; rule: RefusalRule; detail: string };

/** Type `text` against the named schema. Refusals keep the core's rule and its data-independent detail. */
export function derive(text: string, schemaId: string, overrides: LabelOverrides = {}): Derivation {
  const schema = schemaFor(schemaId, overrides);
  if (schema === undefined) return { ok: false, rule: 'type-error', detail: `unknown schema ${schemaId}` };
  try {
    const typed = typeProbe({ id: 'draft', text, schemaId, sender: '', sig: '' }, parseProbe(text), schema);
    return { ok: true, typed, schema, decision: releaseRule(typed) };
  } catch (e) {
    if (e instanceof ProbeError) return { ok: false, rule: e.rule, detail: e.detail };
    return { ok: false, rule: 'parse-error', detail: '' };
  }
}

/** The two refusals the gate makes before a ticket's partner is bound (`src/resolvers/gate.ts`, SEC-02). */
const UNBOUND: readonly RefusalRule[] = ['bad-signature', 'wrong-partner'];

/**
 * What a row of the owner's list says before this browser has acted on it. The list keeps a question after it is answered,
 * withheld or expired (`probe.inbox` with `settled: true`), so it no longer empties and reads "No questions yet." (live-check
 * bug 9). Withheld and expired read the same: no answer left, and the charge stands.
 */
export function inboxStatus(item: InboxItem): 'pending' | 'refused' | 'released' | 'withheld' {
  if (item.settled === 'answered') return 'released';
  if (item.settled !== undefined) return 'withheld';
  return item.decision.kind === 'refuse' ? 'refused' : 'pending';
}

/** A question the owner's standing consent answers: released, still waiting, and from the ticket's partner (SEC-02). */
export const isDue = (item: InboxItem, partner: OrgId | undefined): boolean =>
  item.settled === undefined && item.decision.kind === 'release' && item.probe.sender === partner;

/**
 * The partner a ticket is bound to: the sender of the latest inbox probe that was not refused before binding. Only one
 * partner's probes pass the binding until an administrator removes it (`partner.remove`, live check 3, N4); after that
 * the next partner's probes do, and they are the later ones.
 */
export function boundPartner(items: readonly InboxItem[]): OrgId | undefined {
  return [...items].reverse().find((i) => i.decision.kind === 'release' || !UNBOUND.includes(i.decision.rule))?.probe.sender;
}

// Schemas whose records are `lines`. Their field names share nothing (tested), so a probe that names a field fits at most
// one of them; a probe that names no field is explained the same by all of them.
const LINE_SCHEMAS: readonly string[] = ['lines/1', 'jira-issues/1', 'confluence-pages/1', ...DESK_SCHEMA_IDS];

/**
 * Pick the schema from the probe's own `from` clause: requests -> har/1; lines -> the first line schema that knows every
 * field the probe names (lines/1, then the issue and page schemas of the Agent Gate, then the support-desk schemas). A
 * probe no line schema fits is explained with lines/1's error.
 */
export function deriveAuto(text: string, overrides: LabelOverrides = {}): Derivation {
  if (!/^\s*from\s+lines\b/i.test(text)) return derive(text, 'har/1', overrides);
  const first = derive(text, 'lines/1', overrides);
  if (first.ok || first.rule !== 'unknown-field') return first;
  for (const id of LINE_SCHEMAS.slice(1)) {
    const next = derive(text, id, overrides);
    if (next.ok || next.rule !== 'unknown-field') return next;
  }
  return first;
}
