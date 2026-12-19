// What the vendor's panel says about its own side of a case, in words and never as data: an answer, the agent's
// conclusion, and what became of a question the customer's side did not answer. No React, no I/O, so tests drive it.
// Everything here comes from probe text and the typed answers that already crossed (I-1, I-6). The agent's conclusion
// (`diagnosisView`, with the demo pack it reads) is in ./diagnosis-view: the issue panel loads it when a conclusion arrives,
// not in its first download.
import type { AnswerItem, Crossing, RefusalRule } from '@veil/core';
import { COPY, t } from './copy';
import { deriveAuto } from './derive';
import { formatAnswer, refusalText } from './format';

/** The answer in words. The backend sends each answer with its question, so this works on a fresh browser too. */
export function answerLine(answer: AnswerItem): string {
  const d = deriveAuto(answer.probeText);
  if (d.ok) return formatAnswer(d.typed.shape, answer.value, d.schema.dictionaries);
  return Array.isArray(answer.value) ? answer.value.join(', ') : String(answer.value);
}

// --- the bits received --------------------------------------------------------------------------------------------------

/** "{c} bits received in answers", and "1 bit" for one. */
export const receivedLine = (bits: number): string =>
  bits === 1 ? t('tx.panel.budget.received.one') : t('tx.panel.budget.received', { c: bits });

/**
 * Bits spent, as the asker's meter shows them (live-check bug 7). The ledger is the data owner's: on a site that only asks,
 * its account for the partner has no entry, and the charges reach it as the costs of the answers. On a site that is also the
 * owner (the guided demo's loopback) the ledger holds every charge, each answer's among them, so it is never the smaller.
 */
export const askerSpent = (ledgerSpent: number, received: number): number => Math.max(ledgerSpent, received);

// --- what became of a question that was not answered -------------------------------------------------------------------

/**
 * `waiting`: no notice yet. `refused`: the customer's gate refused it, for `rule` when this site can name it (a refusal
 * charges nothing, I-2). `withheld`: the gate allowed it and no answer was sent: the owner declined or the answer could
 * not be made, and the charge stands (D-30).
 */
export type SentStatus = { kind: 'waiting' } | { kind: 'refused'; rule?: RefusalRule } | { kind: 'withheld' };

/** A rule this screen has words for. A notice carries a rule name from another site, so it is checked, not trusted. */
const hasWords = (rule: string): rule is RefusalRule => Object.hasOwn(COPY, `rf.${rule}`);

/** The rule the type checker gives the question's own text, if it refuses: the same check the draft box shows. */
function ruleOfText(text: string): RefusalRule | undefined {
  const d = deriveAuto(text);
  if (!d.ok) return d.rule;
  return d.decision.kind === 'refuse' ? d.decision.rule : undefined;
}

/**
 * What the asker's own site knows about a question it sent and has no answer to. The customer's refusal reaches this
 * site as a `refusal` crossing whose `ref` is the question's id (flow.md: "refusal envelope"), so the panel reads the
 * timeline rather than guessing from silence. A withheld notice is marked `withheld`; the notice this site records says
 * which it was (`role: 'asker'`, D-230), so a refusal for a rule the text does not show (another partner's ticket, the
 * budget) reads as refused, not withheld (live check 3, N3). No rule travels with the notice (D-58): it is the one a row
 * names (the owner's own, over loopback), else the one the question's own text earns, since a refusal depends on text and
 * schema alone (I-2). A nameless row with no role predates D-230 and reads as before.
 */
export function sentStatus(probe: { id: string; text: string }, crossings: readonly Crossing[]): SentStatus {
  const notices = crossings.filter((c) => c.kind === 'refusal' && c.ref === probe.id);
  if (notices.length === 0) return { kind: 'waiting' };
  if (notices.some((c) => c.withheld === true)) return { kind: 'withheld' };
  const named = notices.map((c) => c.rule).find((r): r is RefusalRule => r !== undefined && hasWords(r));
  const rule = named ?? ruleOfText(probe.text);
  if (rule !== undefined) return { kind: 'refused', rule };
  return notices.some((c) => c.role === 'asker') ? { kind: 'refused' } : { kind: 'withheld' };
}

/** The words for a refusal: the rule's own, or, when this site cannot name it, that it was refused and cost nothing. */
export const refusedHeadline = (rule: RefusalRule | undefined): string =>
  rule === undefined ? t('tx.panel.refused.unnamed') : refusalText(rule, '').headline;

/**
 * What a loop that waits on one sent question should do next (B-17): `waiting` keeps waiting; anything else is a reason to
 * stop. `answered` once its answer is listed; `refused` or `withheld` once the customer's notice says none is coming.
 */
export function outcomeOf(
  probe: { id: string; text: string },
  answers: readonly { probeId: string }[],
  crossings: readonly Crossing[],
): 'answered' | SentStatus['kind'] {
  return answers.some((a) => a.probeId === probe.id) ? 'answered' : sentStatus(probe, crossings).kind;
}

/**
 * What to say aloud (design-doc §21) when questions that were waiting have been refused or withheld since the last time.
 * `announced` holds the ids already said, so each question is announced once; the caller adds the returned `ids` to it.
 * The words are the ones the list row shows.
 */
export function announceSettled(
  waiting: readonly { id: string; text: string }[],
  crossings: readonly Crossing[],
  announced: ReadonlySet<string>,
): { text: string; ids: string[] } | undefined {
  const ids: string[] = [];
  const lines: string[] = [];
  for (const probe of waiting) {
    if (announced.has(probe.id)) continue;
    const status = sentStatus(probe, crossings);
    if (status.kind === 'waiting') continue;
    ids.push(probe.id);
    lines.push(status.kind === 'refused' ? `${t('tx.status.refused')}. ${refusedHeadline(status.rule)}` : t('tx.status.withheld'));
  }
  return ids.length === 0 ? undefined : { text: lines.join(' '), ids };
}

/**
 * The ids `announceSettled` treats as already said when the timeline is first read on this screen: questions settled
 * before the screen opened. One asked on this screen (`askedHere`) is never among them, so its outcome replaces "Checking
 * the question" even when the notice arrived before that first read (live check 3, N3).
 */
export function alreadySettled(
  waiting: readonly { id: string; text: string }[],
  crossings: readonly Crossing[],
  askedHere: ReadonlySet<string>,
): Set<string> {
  return new Set(waiting.filter((p) => !askedHere.has(p.id) && sentStatus(p, crossings).kind !== 'waiting').map((p) => p.id));
}

// --- a cheaper form the data owner asked for (least-disclosure request, owner approval 2026-12-18) --------------------------

/**
 * The form the data owner asked this site to send in place of the question `probeId`, as the `cheaper-request` row holds it.
 * The backend keeps that row only after its own check (a form of this site's own question, released by this site's schema at
 * no more bits), so the text is a question, not a message. Undefined when no request came.
 */
export function requestedForm(probeId: string, crossings: readonly Crossing[]): { text: string; costBits: number } | undefined {
  return crossings.find((c) => c.kind === 'cheaper-request' && c.ref === probeId)?.requested;
}
