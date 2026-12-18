// The agent's conclusion in words (AT-14), apart from the rest of the asker's view (panel first-paint budget): it carries the
// bundled packs (their JSON and the pack validator) and is read only when `agent.next` has sent a conclusion, so the issue
// panel fetches this file then and not before. No React, no I/O, so tests drive it. Nothing here shows the raw text or an id.
import { validatePack } from '@veil/core';
import type { AnswerItem, Diagnosis, Pack } from '@veil/core';
import demoJson from '../../packs/demo.pack.json';
import freshdeskJson from '../../packs/freshdesk.pack.json';
import servicenowJson from '../../packs/servicenow.pack.json';
import zendeskJson from '../../packs/zendesk.pack.json';
import { t } from './copy';
import { answerLine } from './asker-view';

const checked = validatePack(demoJson);
const PACK: Pack | undefined = checked.ok ? checked.pack : undefined;

const BUNDLED: Readonly<Record<string, unknown>> = {
  'har/1': demoJson,
  'zendesk-tickets/1': zendeskJson,
  'freshdesk-tickets/1': freshdeskJson,
  'servicenow-incidents/1': servicenowJson,
};

/** The pack written for a kind of file (a schema id), or undefined when there is none. Its causes are the ones a diagnosis names. */
export function packFor(schemaId: string): Pack | undefined {
  const result = Object.hasOwn(BUNDLED, schemaId) ? validatePack(BUNDLED[schemaId]) : undefined;
  return result?.ok === true ? result.pack : undefined;
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** `agent.next` sends the diagnosis as the JSON of a core `Diagnosis`. Anything that does not fit is not a diagnosis. */
function parseDiagnosis(raw: string): Diagnosis | undefined {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof v !== 'object' || v === null) return undefined;
  const d = v as Record<string, unknown>;
  const citations = d['citations'];
  if (!isStrings(citations)) return undefined;
  if (d['kind'] === 'cause' && typeof d['cause'] === 'string') return { kind: 'cause', cause: d['cause'], citations };
  if (d['kind'] === 'undetermined' && isStrings(d['remaining'])) {
    return { kind: 'undetermined', remaining: d['remaining'], citations };
  }
  return undefined;
}

/** The conclusion as a screen shows it. Empty strings and lists mean "nothing to show here". */
export interface DiagnosisView {
  kind: 'cause' | 'undetermined' | 'unreadable';
  /** "Likely cause", or the sentence for a run that did not settle on one. */
  headline: string;
  /** The cause in the pack's own words. */
  title: string;
  explain: string;
  fix: string;
  /** Titles of the causes that still fit (an undetermined run). */
  possible: string[];
  /** The questions the conclusion rests on, each with the answer that came back. */
  cited: { question: string; answer: string }[];
  /** "Based on {n} answers. {c} of budget used." */
  basis: string;
}

const unreadable = (): DiagnosisView => ({
  kind: 'unreadable',
  headline: t('tx.panel.diagnosis.unreadable'),
  title: '',
  explain: '',
  fix: '',
  possible: [],
  cited: [],
  basis: '',
});

/** The conclusion of a run over a kind of file: read with the pack written for that kind, or "unreadable" when there is none. */
export function diagnosisViewFor(raw: string, answers: readonly AnswerItem[], schemaId: string): DiagnosisView {
  const pack = packFor(schemaId);
  return pack === undefined ? unreadable() : diagnosisView(raw, answers, pack);
}

const bitsText = (bits: number): string => (bits === 1 ? t('tx.cost.one') : t('tx.cost.bits', { c: bits }));

/**
 * The agent's diagnosis as readable text. `raw` is what `agent.next` returned; `answers` are the typed answers this
 * ticket has received, matched to the cited questions by their text. Never returns the raw string or an id.
 */
export function diagnosisView(raw: string, answers: readonly AnswerItem[], pack: Pack | undefined = PACK): DiagnosisView {
  const view = unreadable();
  const d = parseDiagnosis(raw);
  if (d === undefined || pack === undefined) return view;

  const cause = d.kind === 'cause' ? pack.causes.find((c) => c.id === d.cause) : undefined;
  if (d.kind === 'cause' && cause === undefined) return view; // a cause this pack does not know: nothing honest to say

  const cited: DiagnosisView['cited'] = [];
  let bits = 0;
  for (const id of d.citations) {
    const probe = pack.probes.find((p) => p.id === id);
    const item = probe === undefined ? undefined : answers.find((a) => a.probeText === probe.text);
    if (probe === undefined || item === undefined) continue;
    cited.push({ question: probe.text, answer: answerLine(item) });
    bits += item.costBits;
  }
  const basis =
    d.citations.length === 0
      ? ''
      : d.citations.length === 1
        ? t('tx.panel.diagnosis.basis.one', { c: bitsText(bits) })
        : t('tx.panel.diagnosis.basis', { n: d.citations.length, c: bitsText(bits) });

  if (cause !== undefined) {
    return {
      ...view,
      kind: 'cause',
      headline: t('tx.panel.diagnosis.title'),
      title: cause.title,
      explain: cause.explain ?? '',
      fix: cause.fix === undefined ? '' : t('tx.panel.diagnosis.fix', { fix: cause.fix }),
      cited,
      basis,
    };
  }
  const still = d.kind === 'undetermined' ? d.remaining : [];
  return {
    ...view,
    kind: 'undetermined',
    headline: t('tx.panel.diagnosis.undetermined'),
    possible: pack.causes.filter((c) => still.includes(c.id)).map((c) => c.title),
    cited,
    basis,
  };
}
