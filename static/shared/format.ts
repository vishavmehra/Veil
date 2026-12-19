// Plain formatting for screens: sizes, hashes, costs, answers, refusals. No state, no I/O.
import { MAX_BUCKETS, REFUSAL_EXPLAIN_CHARS } from '@veil/core';
import type { AgentProviderName, AgentStandby, AnswerValue, OutputShape, RefusalRule, Schema } from '@veil/core';
import { t, tPage } from './copy';
import type { CopyId } from './copy';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** The first 12 hex characters of a hash: enough to compare by eye, short enough to read. */
export const shortHash = (hash: string): string => hash.slice(0, 12);

/** A partner is known by its id until it has a name. */
export const partnerLabel = (id: string): string => (id.length > 8 ? `${id.slice(0, 8)}…` : id);

/**
 * A partner in a sentence: its name, else a short id, else "your partner". Never empty, so a line like "sent to or
 * received from {partner}" always reads whole, even before the partner list has loaded or when no partner is set up.
 */
export function partnerName(id: string | undefined, known: readonly { id: string; name: string }[] = []): string {
  if (id === undefined || id === '') return t('tx.insp.partner.fallback');
  const name = known.find((p) => p.id === id)?.name.trim() ?? '';
  return name === '' ? partnerLabel(id) : name;
}

/**
 * A partner where identity matters (the Inspector header, a picker, an export): its name with the short id beside it, so a
 * label that only this site's administrator typed is never the only thing a reader sees. With no name it is the short id alone.
 */
export function partnerWithId(id: string | undefined, known: readonly { id: string; name: string }[] = []): string {
  const name = partnerName(id, known);
  return id === undefined || id === '' || name === partnerLabel(id) ? name : tPage('tx.partner.withId', { name, id: partnerLabel(id) });
}

/**
 * A partner as a picker lists it: its name, and the short id beside it only when another partner in the list has the same
 * name. Names are labels an administrator typed and nothing makes them unique, so two options must never read the same.
 */
export function partnerOptionText(id: string, known: readonly { id: string; name: string }[]): string {
  const name = partnerName(id, known);
  const clash = known.some((p) => p.id !== id && partnerName(p.id, known).toLowerCase() === name.toLowerCase());
  return clash ? partnerWithId(id, known) : name;
}

export function formatCost(bits: number): string {
  if (bits === 0) return t('tx.cost.free');
  return bits === 1 ? t('tx.cost.one') : t('tx.cost.bits', { c: bits });
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** A time given as epoch milliseconds (a log event's `sourceAt`). A value outside the date range is shown as the number it is. */
export function formatEpoch(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toLocaleString();
}

function bucketText(edges: readonly number[], index: number): string {
  const lo = edges[index];
  if (lo === undefined) return String(index);
  const next = edges[index + 1];
  if (next === undefined) return t('tx.panel.answer.bucket.top', { lo });
  const hi = next - 1;
  return hi <= lo ? t('tx.panel.answer.exact', { v: lo }) : t('tx.panel.answer.bucket', { lo, hi });
}

function scalarText(shape: OutputShape, value: unknown, dictionaries: Schema['dictionaries']): string {
  switch (shape.kind) {
    case 'bool':
      return t(value === true || value === 1 ? 'tx.panel.answer.bool.true' : 'tx.panel.answer.bool.false');
    case 'buckets':
      return typeof value === 'number' ? bucketText(shape.edges, value) : String(value);
    case 'dict': {
      const entries = Object.hasOwn(dictionaries, shape.dict) ? dictionaries[shape.dict] : undefined;
      const entry = typeof value === 'number' ? entries?.[value] : undefined;
      return entry === undefined || entry === 'other' ? t('tx.panel.answer.other') : entry;
    }
    case 'grouped':
      return String(value); // grouping does not nest (technical-doc §3.2)
    default: {
      const unreachable: never = shape;
      return String(unreachable);
    }
  }
}

/** An answer in words, from its declared shape. Never shows more than the value that left. */
export function formatAnswer(shape: OutputShape, value: AnswerValue, dictionaries: Schema['dictionaries']): string {
  if (shape.kind === 'grouped' && Array.isArray(value)) {
    return value.map((v, i) => t('tx.panel.answer.group', { i: i + 1, a: scalarText(shape.inner, v, dictionaries) })).join('; ');
  }
  return scalarText(shape, value, dictionaries);
}

const PROVIDER_NAME = {
  claude: 'tx.provider.claude',
  nebius: 'tx.provider.nebius',
  meta: 'tx.provider.meta',
  rovo: 'tx.provider.rovo',
} as const satisfies Record<Exclude<AgentProviderName, 'none'>, CopyId>;

/**
 * Which model the agent asked, in words. A model outside Atlassian says what is sent to it (`gs.limit.model`); `none`
 * says no model was used, or, with `standby`, that a model is set up and was not asked. Rovo is the agent platform
 * itself, so it is named without that warning.
 */
export function modelLine(provider: AgentProviderName, standby?: AgentStandby): string {
  if (provider === 'none') {
    return standby === undefined ? t('tx.panel.model.none') : t('tx.panel.model.standby', { provider: t(PROVIDER_NAME[standby]) });
  }
  const name = t(PROVIDER_NAME[provider]);
  return provider === 'rovo' ? t('tx.panel.model', { provider: name }) : t('tx.panel.model.external', { provider: name });
}

/** What an output shape allows, in words (for the type derivation). */
export function describeShape(shape: OutputShape): string {
  switch (shape.kind) {
    case 'bool':
      return t('tx.shape.bool');
    case 'buckets':
      return t('tx.shape.buckets', { k: shape.edges.length });
    case 'dict':
      return t('tx.shape.dict');
    case 'grouped':
      return t('tx.shape.grouped', { g: shape.groups });
    default: {
      const unreachable: never = shape;
      return String(unreachable);
    }
  }
}

/**
 * A refusal in the calm voice of content.md §4.3. The headline is fixed text for the rule. `detail` is written by the
 * core from probe text and schema only (constraints §5), so showing it cannot reveal anything about a file.
 */
export function refusalText(rule: RefusalRule, detail: string): { headline: string; detail: string } {
  const id: CopyId = `rf.${rule}`;
  return {
    headline: t(id, { max: MAX_BUCKETS }),
    detail: detail.length > REFUSAL_EXPLAIN_CHARS ? `${detail.slice(0, REFUSAL_EXPLAIN_CHARS)}…` : detail,
  };
}
