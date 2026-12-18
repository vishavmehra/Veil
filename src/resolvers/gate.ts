// The gate on the data owner's side (technical-doc §4.1, protected logic P-14). Order, always:
//   verify -> parse -> type -> release rule -> budget (all in core `decide`), then charge, then record, then answer.
// The charge is written before anything else sees the decision, and nothing here ever refunds it (I-2): a probe that
// is later withheld, fails to evaluate or never gets an answer stays charged. `decide` gets the probe text and the
// schema only; no record data reaches this file (I-1), and it never imports the evaluator.
import {
  DEFAULT_TICKET_BUDGET_BITS,
  MAX_PENDING_PROBES,
  MAX_TICKET_BUDGET_BITS,
  ProbeError,
  SCHEMAS,
  ZERO_HASH,
  charge,
  costBits,
  decide,
  lookupField,
  parseProbe,
  probeSigningText,
  rank,
  recordRefusal,
  typeProbe,
  ulid,
  valueFitsShape,
  withOverrides,
  type Accounts,
  type Answer,
  type AnswerItem,
  type AnswerValue,
  type GateDecision,
  type Label,
  type OrgId,
  type Partner,
  type Probe,
  type ResolverRequest,
  type ResolverResponse,
  type Schema,
} from '@veil/core';
import { hex, sign, unhex, utf8, verify } from '@veil/crypto';
import type { Deps } from '../deps';
import { siteIdentity } from '../state/identity';
import { isOrg, isScope } from '../state/keys';
import { loadAccounts, saveRecorded } from '../state/ledger';
import { getPartner } from '../state/partners';
import {
  appendTranscript,
  bindTicket,
  loadAnswer,
  loadPolicy,
  loadProbe,
  loadOutProbe,
  outProbesOfScope,
  pendingProbes,
  probesOfScope,
  recordCrossing,
  saveAnswer,
  saveOutProbe,
  savePolicy,
  saveProbe,
  type ProbeRecord,
} from '../state/records';
import { enqueueAndFlush } from '../transport/outbox';

const HEX64 = /^[0-9a-f]{64}$/;
const isTicketScope = (s: unknown): s is string => isScope(s) && s !== 'relationship';
const issueKeyOf = (scope: string): string => scope.slice('ticket:'.length);
const refuse = (rule: Extract<GateDecision, { kind: 'refuse' }>['rule'], detail: string): GateDecision => ({
  kind: 'refuse',
  rule,
  detail,
});

/** Throws unless the Jira user making this call is an administrator. */
export async function requireAdmin(deps: Deps): Promise<void> {
  if (!(await deps.platform.jira.isAdmin())) throw new Error('only a Jira administrator can do this');
}

/**
 * The schema in force for a ticket (D-28): the policy's schema with its label overrides, else the probe's own.
 * Exported (no logic change, owner approval 2026-12-18) so the least-disclosure request prices forms with the gate's schema.
 */
export async function schemaInForce(deps: Deps, scope: string, probe: Probe): Promise<Schema | undefined> {
  const policy = await loadPolicy(deps, scope);
  const id = policy?.schemaId ?? probe.schemaId;
  const base = Object.hasOwn(SCHEMAS, id) ? SCHEMAS[id] : undefined;
  if (base === undefined || probe.schemaId !== id) return undefined;
  return policy === undefined ? base : withOverrides(base, policy.labelOverrides);
}

const verifierFor =
  (partner: Partner) =>
  (probe: Probe): boolean =>
    probe.sender === partner.id &&
    /^[0-9a-f]{128}$/.test(probe.sig) &&
    verify(unhex(probe.sig), utf8(probeSigningText(probe)), unhex(partner.signKey));

/**
 * The decision before the charge (P-14). The signature first; then two refusals decided from the sender and stored
 * state only (I-2): a ticket answers the one partner bound to it (SEC-02), and at most MAX_PENDING_PROBES released
 * probes wait for the owner's browser at a time (SEC-07); then core `decide` (verify, parse, type, release rule, budget).
 * ponytail: the pending count is read, not claimed, so concurrent probes can overshoot it by their own number.
 */
async function gateDecision(
  deps: Deps,
  probe: Probe,
  scope: string,
  partner: Partner,
  accounts: Accounts,
): Promise<GateDecision> {
  const verifySig = verifierFor(partner);
  if (!verifySig(probe)) return refuse('bad-signature', 'the probe signature does not verify');
  if ((await bindTicket(deps, scope, partner.id)) !== partner.id)
    return refuse('wrong-partner', 'this ticket is bound to another partner');
  if ((await pendingProbes(deps, scope)) >= MAX_PENDING_PROBES)
    return refuse('rate-limit', `this ticket already has ${MAX_PENDING_PROBES} unanswered probes`);
  const schema = await schemaInForce(deps, scope, probe);
  return schema === undefined
    ? refuse('type-error', 'this ticket does not use the schema the probe was written for')
    : decide(probe, schema, accounts, verifySig);
}

/**
 * The whole decision for one probe: decide, charge (or record the refusal), then store the record, the transcript
 * entry and the crossing. Idempotent per probe id (D-38): a second call returns the first decision and charges
 * nothing. A lost write race on a ledger entry throws, so a probe is never charged twice and never released
 * uncharged.
 * ponytail: two concurrent first calls for the same id can both reach the ledger claim; the loser's claim fails and
 * it throws. A crash between the ledger write and `saveProbe` overcharges on retry, which is the safe side.
 */
export async function decideAndCharge(deps: Deps, probe: Probe, scope: string): Promise<ProbeRecord> {
  if (!isTicketScope(scope)) throw new Error('gate: a probe belongs to a ticket scope');
  const known = await loadProbe(deps, probe.id);
  if (known !== undefined) return known;
  const partner = await getPartner(deps, probe.sender);
  if (partner === undefined || partner.state !== 'active')
    throw new Error('gate: the sender is not an active partner');

  const accounts = await loadAccounts(deps, partner.id, scope);
  let decision = await gateDecision(deps, probe, scope, partner, accounts);

  const at = new Date(deps.now()).toISOString();
  let recorded;
  if (decision.kind === 'release') {
    try {
      recorded = charge(accounts, decision.costBits, probe.id, at);
    } catch (e) {
      if (!(e instanceof ProbeError)) throw e;
      decision = refuse(e.rule, e.detail); // the balance moved between `decide` and now
      recorded = recordRefusal(accounts, probe.id, at);
    }
  } else {
    recorded = recordRefusal(accounts, probe.id, at);
  }
  await saveRecorded(deps, partner.id, scope, recorded); // P-14: the charge is on disk before anything is released

  const record: ProbeRecord = {
    v: 1,
    probe,
    scope,
    partner: partner.id,
    decision,
    status: decision.kind === 'release' ? 'charged' : 'refused',
    receivedAt: deps.now(),
  };
  await saveProbe(deps, record);
  await appendTranscript(deps, scope, {
    ticket: issueKeyOf(scope),
    fileHash: ZERO_HASH, // the file is not known yet; the answer entry carries its hash
    probeId: probe.id,
    probeText: probe.text,
    decision,
  });
  await recordCrossing(
    deps,
    partner.id,
    decision.kind === 'release'
      ? { kind: 'probe', ref: probe.id, costBits: decision.costBits }
      : { kind: 'refusal', ref: probe.id, costBits: 0, rule: decision.rule },
  );
  deps.log('gate.decided', { probe: probe.id, release: decision.kind === 'release' });
  return record;
}

/** Tells the asker what became of its probe. The notice is a crossing too (I-3). Carries a rule name, nothing else. */
export async function notifyDecision(
  deps: Deps,
  record: ProbeRecord,
  status: 'refused' | 'withheld',
): Promise<void> {
  const rule = record.decision.kind === 'refuse' ? record.decision.rule : undefined;
  await enqueueAndFlush(deps, record.partner, {
    type: 'control',
    op: 'policy',
    data: { kind: 'decision', probeId: record.probe.id, status, ...(rule !== undefined ? { rule } : {}) },
  });
}

/** `gate.decide`: the decision for a probe, from the gate (D-38: the same one the inbound handler already made). */
export async function gateDecide(
  deps: Deps,
  req: ResolverRequest<'gate.decide'>,
): Promise<ResolverResponse<'gate.decide'>> {
  return (await decideAndCharge(deps, req.probe, req.scope)).decision;
}

/** `gate.recordAnswer`: the browser evaluated a released probe; the backend checks the value against the stored shape. */
export async function gateRecordAnswer(
  deps: Deps,
  req: Extract<ResolverRequest<'gate.recordAnswer'>, { value: AnswerValue }>, // the answer form; `withhold` is `resolvers/owner.ts`
): Promise<ResolverResponse<'gate.recordAnswer'>> {
  const { probeId, value, tick, fileHash } = req;
  const rec = await loadProbe(deps, probeId);
  if (rec === undefined || rec.decision.kind !== 'release') return { ok: false };
  if (!Number.isSafeInteger(tick) || tick < 0 || !HEX64.test(fileHash)) return { ok: false };
  if (rec.status === 'answered') {
    const stored = await loadAnswer(deps, probeId);
    return { ok: JSON.stringify(stored?.value) === JSON.stringify(value) }; // a retry of the same answer is fine
  }
  if (rec.status !== 'charged') return { ok: false };

  // The shape is re-derived from the probe text and the schema in force, never taken from the browser.
  const schema = await schemaInForce(deps, rec.scope, rec.probe);
  if (schema === undefined) return { ok: false };
  const typed = typeProbe(rec.probe, parseProbe(rec.probe.text), schema);
  if (!valueFitsShape(typed.shape, value, schema.dictionaries)) return { ok: false };

  const answer: Answer = { probeId, value, costBits: rec.decision.costBits, tick };
  const entry = await appendTranscript(deps, rec.scope, {
    ticket: issueKeyOf(rec.scope),
    fileHash,
    probeId,
    probeText: rec.probe.text,
    decision: rec.decision,
    answer: value,
  });
  await saveAnswer(deps, answer);
  await saveProbe(deps, { ...rec, status: 'answered' });
  await recordCrossing(deps, rec.partner, { kind: 'answer', ref: probeId, costBits: answer.costBits });
  try {
    await enqueueAndFlush(deps, rec.partner, {
      type: 'answer',
      scope: rec.scope,
      answer,
      transcriptHash: entry.hash,
    });
  } catch (e) {
    // ponytail: the answer is recorded; if the envelope could not even be queued (partner suspended) it is not resent.
    deps.log('gate.answer_not_queued', {
      probe: probeId,
      reason: e instanceof Error ? e.message.slice(0, 80) : 'error',
    });
  }
  return { ok: true };
}

/**
 * The owner declines to release a charged probe. The charge stands (I-2). The portal reaches it through
 * `gate.recordAnswer` with `{ probeId, withhold: true }` (`resolvers/owner.ts`); tests call it directly. Its row is a
 * `refusal` marked `withheld`, so the Inspector does not call it refused (live check 2, bug 2).
 */
export async function markWithheld(deps: Deps, probeId: string): Promise<boolean> {
  const rec = await loadProbe(deps, probeId);
  if (rec === undefined || rec.status !== 'charged') return false;
  await saveProbe(deps, { ...rec, status: 'withheld' });
  await recordCrossing(deps, rec.partner, { kind: 'refusal', ref: probeId, costBits: 0, withheld: true });
  await notifyDecision(deps, rec, 'withheld');
  return true;
}

/**
 * `gate.setPolicy`: schema, budget and label overrides for a ticket. Overrides may only raise a label above the schema
 * (D-28). Overrides are merged into the stored ones, never replaced (SEC-01): a field left out keeps its override, so a
 * save that does not mention a label (the portal's default accept) cannot undo an administrator's raise. Lowering a
 * stored override, changing the ticket's schema or raising the budget is the administrator's call.
 */
export async function gateSetPolicy(
  deps: Deps,
  req: ResolverRequest<'gate.setPolicy'>,
): Promise<ResolverResponse<'gate.setPolicy'>> {
  const { scope, schemaId, budgetBits } = req;
  const labelOverrides = req.labelOverrides ?? {};
  if (!isTicketScope(scope)) throw new Error('policy: a policy belongs to a ticket scope');
  const base = Object.hasOwn(SCHEMAS, schemaId) ? SCHEMAS[schemaId] : undefined;
  if (base === undefined) throw new Error('policy: unknown schema');
  if (!Number.isSafeInteger(budgetBits) || budgetBits < 0 || budgetBits > MAX_TICKET_BUDGET_BITS) {
    throw new Error(`policy: the budget is a whole number from 0 to ${MAX_TICKET_BUDGET_BITS} bits`);
  }
  const cleaned: Record<string, Label> = {};
  for (const [name, label] of Object.entries(labelOverrides)) {
    const spec = lookupField(base, name);
    if (spec === undefined) throw new Error('policy: an override names a field the schema does not have');
    if (label !== 'public' && label !== 'secret' && label !== 'sealed')
      throw new Error('policy: unknown label');
    if (rank(label) < rank(spec.label)) throw new Error('policy: an override can only raise a label');
    cleaned[name] = label;
  }
  const before = await loadPolicy(deps, scope);
  const schemaChanged = before !== undefined && before.schemaId !== schemaId;
  // Earlier overrides that are still raises over this schema (all of them, unless the schema changed).
  const kept = Object.fromEntries(
    Object.entries(before?.labelOverrides ?? {}).filter(([name, label]) => {
      const spec = lookupField(base, name);
      return spec !== undefined && rank(label) >= rank(spec.label);
    }),
  );
  const lowers = Object.entries(cleaned).some(([name, label]) => {
    const was = kept[name];
    return was !== undefined && rank(label) < rank(was);
  });
  if (schemaChanged || lowers || budgetBits > (before?.budgetBits ?? DEFAULT_TICKET_BUDGET_BITS)) {
    await requireAdmin(deps);
  }
  await savePolicy(deps, scope, { v: 1, schemaId, budgetBits, labelOverrides: { ...kept, ...cleaned } });
  return { ok: true };
}

/** `probe.send`: the counterparty asks a typed question. Signed with the site key, queued, sent stop-and-wait. */
export async function probeSend(
  deps: Deps,
  req: ResolverRequest<'probe.send'>,
): Promise<ResolverResponse<'probe.send'>> {
  const { partner: partnerId, text, schemaId, scope } = req;
  if (!isOrg(partnerId) || !isTicketScope(scope)) throw new Error('probe: bad partner or scope');
  const partner = await getPartner(deps, partnerId);
  if (partner === undefined || partner.state !== 'active')
    throw new Error('probe: the connection is not active');
  try {
    parseProbe(text); // an early check for the asker; the data owner's gate decides for real
  } catch (e) {
    if (e instanceof ProbeError) throw new Error(`probe: ${e.detail}`, { cause: e });
    throw e;
  }
  const me = await siteIdentity(deps);
  const id = ulid(deps.now(), deps.rand(10));
  const probe: Probe = {
    id,
    text,
    schemaId,
    sender: me.org,
    sig: hex(sign(utf8(probeSigningText({ id, text, schemaId })), me.sign.secretKey)),
  };
  await saveOutProbe(deps, { v: 1, probe, scope, to: partnerId, sentAt: deps.now(), status: 'sent' });
  await recordCrossing(deps, partnerId, { kind: 'probe', ref: id, costBits: 0, role: 'asker' });
  await enqueueAndFlush(deps, partnerId, { type: 'probe', scope, probe });
  return { probeId: id };
}

/**
 * `probe.inbox`: probes waiting for the owner, each with the decision the gate already made (D-38). With `settled: true`,
 * also the ones answered, withheld or expired, each marked with what became of it, so the owner's list keeps a question
 * after it is answered (live-check bug 9). The same records are read either way.
 */
export async function probeInbox(
  deps: Deps,
  req: ResolverRequest<'probe.inbox'>,
): Promise<ResolverResponse<'probe.inbox'>> {
  if (!isTicketScope(req.scope)) throw new Error('inbox: bad scope');
  const recs = await probesOfScope(deps, req.scope);
  return recs.flatMap((r) => {
    const item = { probe: r.probe, decision: r.decision };
    if (r.status === 'charged' || r.status === 'refused') return [item];
    return req.settled === true ? [{ ...item, settled: r.status }] : [];
  });
}

/**
 * `answers.list`: answers for a ticket, on either side (the owner's own and the ones the asker received), each with the
 * text of the probe it answers. That text is the asker's own question or the one the owner's gate stored; never data.
 */
export async function answersList(
  deps: Deps,
  req: ResolverRequest<'answers.list'>,
): Promise<ResolverResponse<'answers.list'>> {
  if (!isTicketScope(req.scope)) throw new Error('answers: bad scope');
  const textOf = new Map<string, string>();
  for (const o of await outProbesOfScope(deps, req.scope)) if (o.status === 'answered') textOf.set(o.probe.id, o.probe.text);
  for (const r of await probesOfScope(deps, req.scope)) if (r.status === 'answered') textOf.set(r.probe.id, r.probe.text);
  const items = await Promise.all(
    [...textOf].map(async ([id, probeText]) => {
      const answer = await loadAnswer(deps, id);
      return answer === undefined ? undefined : { ...answer, probeText };
    }),
  );
  return items.filter((a): a is AnswerItem => a !== undefined);
}

/** An answer arrived from the data owner for a probe this site sent (inbound handler). */
export async function receiveAnswer(
  deps: Deps,
  from: OrgId,
  scope: string,
  answer: Answer,
): Promise<'ok' | 'rejected'> {
  const out = await loadOutProbe(deps, answer.probeId);
  if (out === undefined || out.to !== from || out.scope !== scope || out.status !== 'sent') return 'rejected';
  const schema = Object.hasOwn(SCHEMAS, out.probe.schemaId) ? SCHEMAS[out.probe.schemaId] : undefined;
  if (schema === undefined) return 'rejected';
  const typed = typeProbe(out.probe, parseProbe(out.probe.text), schema);
  if (!valueFitsShape(typed.shape, answer.value, schema.dictionaries)) return 'rejected';
  // SEC-10: the cost is recomputed here, not taken from the owner. The owner's own label raises (which this site does
  // not see) can only make a Public result Secret, so its claim is either our cost or the Secret cost of this shape.
  const raised = costBits('secret', typed.shape, typed.declassifier, schema.dictionaries);
  const costOk = answer.costBits === typed.costBits || answer.costBits === raised;
  const recorded: Answer = costOk ? answer : { ...answer, costBits: typed.costBits };
  if (!costOk) {
    deps.log('answer.cost_mismatch', { probe: answer.probeId, claimed: answer.costBits, recorded: typed.costBits });
  }
  await saveAnswer(deps, recorded);
  await saveOutProbe(deps, { ...out, status: 'answered' });
  await recordCrossing(deps, from, { kind: 'answer', ref: answer.probeId, costBits: recorded.costBits, role: 'asker' });
  return 'ok';
}

/** The data owner told us what became of a probe (control `policy`, kind `decision`). */
export async function receiveDecisionNotice(
  deps: Deps,
  from: OrgId,
  data: Record<string, unknown>,
): Promise<boolean> {
  const { probeId, status, rule } = data;
  if (typeof probeId !== 'string' || (status !== 'refused' && status !== 'withheld')) return false;
  const out = await loadOutProbe(deps, probeId);
  if (out === undefined || out.to !== from || out.status !== 'sent') return false;
  const safeRule = typeof rule === 'string' && /^[a-z-]{1,32}$/.test(rule) ? rule : undefined;
  await saveOutProbe(deps, { ...out, status, ...(safeRule !== undefined ? { rule: safeRule } : {}) });
  await recordCrossing(deps, from, { kind: 'refusal', ref: probeId, costBits: 0, role: 'asker', ...(status === 'withheld' ? { withheld: true as const } : {}) });
  return true;
}
