// Records the gate and the transport write: ticket policy, probes, answers, the transcript hash chain and the
// crossings list that feeds the Inspector (I-3). The owner of each record is named in architecture §5; other modules
// read through these functions rather than building keys.
import {
  appendEntry,
  type Answer,
  type Crossing,
  type GateDecision,
  type Label,
  type OrgId,
  type Probe,
  type TranscriptEntry,
  type TranscriptFields,
} from '@veil/core';
import { sha256Hex } from '@veil/crypto';
import type { Deps } from '../deps';
import { K } from './keys';

// --- ticket policy (D-28) -------------------------------------------------------------------------------------------

export interface Policy {
  v: 1;
  schemaId: string;
  budgetBits: number;
  labelOverrides: Record<string, Label>;
}

export const loadPolicy = (deps: Deps, scope: string): Promise<Policy | undefined> =>
  deps.store.get<Policy>(K.policy(scope));

export const savePolicy = (deps: Deps, scope: string, policy: Policy): Promise<void> =>
  deps.store.set(K.policy(scope), policy);

// --- ticket binding (SEC-02) ----------------------------------------------------------------------------------------

interface Binding {
  v: 1;
  partner: OrgId;
}

/**
 * The partner a ticket answers. The first partner whose probe for the ticket verifies claims it (create-if-absent, so
 * two first probes cannot both win); every later call returns that partner.
 * ponytail: trust on first probe; there is no rebinding until an administrator tool exists.
 */
export async function bindTicket(deps: Deps, scope: string, partner: OrgId): Promise<OrgId> {
  if (await deps.store.createIfAbsent(K.ticketPartner(scope), { v: 1, partner } satisfies Binding)) return partner;
  const bound = await deps.store.get<Binding>(K.ticketPartner(scope));
  if (bound === undefined) throw new Error('binding: the ticket binding could not be read; retry');
  return bound.partner;
}

/** The partner a ticket answers, or undefined when no probe for it has been accepted yet. A read: it never claims the ticket. */
export async function loadTicketPartner(deps: Deps, scope: string): Promise<OrgId | undefined> {
  return (await deps.store.get<Binding>(K.ticketPartner(scope)))?.partner;
}

// --- probes received (data owner) -----------------------------------------------------------------------------------

/** `expired`: charged, then nobody answered within PROBE_EXPIRY_MS. The charge stands (D-08, I-2). */
export type ProbeStatus = 'charged' | 'refused' | 'answered' | 'withheld' | 'expired';

export interface ProbeRecord {
  v: 1;
  probe: Probe;
  scope: string;
  partner: OrgId;
  decision: GateDecision;
  status: ProbeStatus;
  receivedAt: number;
}

export const loadProbe = (deps: Deps, id: string): Promise<ProbeRecord | undefined> =>
  deps.store.get<ProbeRecord>(K.probe(id));

/** The inbox index holds each probe's status, so counting the ones waiting is one list, not a read per probe. */
export async function saveProbe(deps: Deps, rec: ProbeRecord): Promise<void> {
  await deps.store.set(K.probe(rec.probe.id), rec);
  await deps.store.set(K.inbox(rec.scope, rec.probe.id), rec.status);
}

/** Released probes of a ticket that the owner's browser has not answered, withheld or let expire (SEC-07). */
export async function pendingProbes(deps: Deps, scope: string): Promise<number> {
  return (await deps.store.list<unknown>(K.inboxPrefix(scope))).filter((r) => r.value === 'charged').length;
}

export async function probesOfScope(deps: Deps, scope: string): Promise<ProbeRecord[]> {
  const ids = (await deps.store.list<unknown>(K.inboxPrefix(scope))).map((r) =>
    r.key.slice(K.inboxPrefix(scope).length),
  );
  const recs = await Promise.all(ids.map((id) => loadProbe(deps, id)));
  return recs.filter((r): r is ProbeRecord => r !== undefined).sort((a, b) => a.receivedAt - b.receivedAt);
}

// --- probes sent (counterparty) -------------------------------------------------------------------------------------

export interface OutProbe {
  v: 1;
  probe: Probe;
  scope: string;
  to: OrgId;
  sentAt: number;
  /** Set when the text is one of the agent pack's own probes, so the planner can match answers to pack probes. */
  packProbeId?: string;
  /** `expired`: no answer within PROBE_EXPIRY_MS, or the outbox gave up delivering it. */
  status: 'sent' | 'answered' | 'refused' | 'withheld' | 'expired';
  /** Rule name of a refusal, as told by the data owner. */
  rule?: string;
}

export const loadOutProbe = (deps: Deps, id: string): Promise<OutProbe | undefined> =>
  deps.store.get<OutProbe>(K.outProbe(id));

export async function saveOutProbe(deps: Deps, rec: OutProbe): Promise<void> {
  await deps.store.set(K.outProbe(rec.probe.id), rec);
  await deps.store.set(K.outScope(rec.scope, rec.probe.id), 1);
}

export async function outProbesOfScope(deps: Deps, scope: string): Promise<OutProbe[]> {
  const prefix = K.outScopePrefix(scope);
  const ids = (await deps.store.list<number>(prefix)).map((r) => r.key.slice(prefix.length));
  const recs = await Promise.all(ids.map((id) => loadOutProbe(deps, id)));
  return recs.filter((r): r is OutProbe => r !== undefined).sort((a, b) => a.sentAt - b.sentAt);
}

// --- answers --------------------------------------------------------------------------------------------------------

export const loadAnswer = (deps: Deps, probeId: string): Promise<Answer | undefined> =>
  deps.store.get<Answer>(K.answer(probeId));

export const saveAnswer = (deps: Deps, answer: Answer): Promise<void> =>
  deps.store.set(K.answer(answer.probeId), answer);

// --- transcript hash chain (technical-doc §3.3, AT-09) --------------------------------------------------------------

/** Loads the chain of one scope in order. O(n); ponytail: a head pointer key when a ticket has thousands of entries. */
export async function loadTranscript(deps: Deps, scope: string): Promise<TranscriptEntry[]> {
  const rows = await deps.store.list<TranscriptEntry>(K.txPrefix(scope));
  return rows.map((r) => r.value).sort((a, b) => a.n - b.n);
}

export async function appendTranscript(
  deps: Deps,
  scope: string,
  fields: TranscriptFields,
): Promise<TranscriptEntry> {
  const chain = await loadTranscript(deps, scope);
  const entry = appendEntry(chain[chain.length - 1], fields, sha256Hex);
  if (!(await deps.store.createIfAbsent(K.tx(scope, entry.n), entry))) {
    throw new Error(`transcript: another write took entry ${entry.n} of ${scope}; retry`);
  }
  return entry;
}

// --- crossings (I-3: everything that crosses between the companies appears in the Inspector) ------------------------

export type NewCrossing = Omit<Crossing, 'n' | 'at'>;

export async function recordCrossing(deps: Deps, partner: OrgId, c: NewCrossing): Promise<Crossing> {
  const existing = await deps.store.list<Crossing>(K.crossingPrefix(partner));
  const last = existing.reduce((m, r) => Math.max(m, r.value.n), -1);
  const crossing: Crossing = { ...c, n: last + 1, at: new Date(deps.now()).toISOString() };
  if (!(await deps.store.createIfAbsent(K.crossing(partner, crossing.n), crossing))) {
    throw new Error('crossings: another write took the next position; retry');
  }
  return crossing;
}

export async function loadCrossings(deps: Deps, partner: OrgId): Promise<Crossing[]> {
  const rows = await deps.store.list<Crossing>(K.crossingPrefix(partner));
  return rows.map((r) => r.value).sort((a, b) => a.n - b.n);
}
