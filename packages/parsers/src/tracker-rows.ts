// What the tracker parsers (Jira issues, Confluence pages) share: reading the snapshot the owner's browser fetched, turning
// a date into a Public age bucket, and ordering the records. Browser-only code, like every parser. P2 Agent Gate.
import { TRACKER_AGE_DAYS } from '../../core/src/config';
import { AGE_DICTIONARY } from '../../core/src/schemas/tracker';
import { FileFormatError } from './rows';

const DAY_MS = 86_400_000;
const NOT_A_SNAPSHOT = 'The data is not a tracker snapshot'; // fixed text: an error here never quotes the data

/** One snapshot of a tracker: `{ v: 1, fetchedAt, <listKey>: [...] }`. The fetcher writes it; the parser reads it. */
export interface TrackerSnapshot {
  readonly fetchedAt: number;
  readonly items: readonly unknown[];
}

export const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Jira writes offsets as `+0000`; `Date.parse` is only specified for `+00:00`. */
export function parseTime(v: unknown): number {
  return typeof v === 'string' ? Date.parse(v.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : Number.NaN;
}

/** Reads the snapshot text. Every failure is the one fixed message. */
export function readSnapshot(text: string, listKey: 'issues' | 'pages'): TrackerSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FileFormatError(NOT_A_SNAPSHOT);
  }
  if (!isObject(parsed) || parsed['v'] !== 1) throw new FileFormatError(NOT_A_SNAPSHOT);
  const list = parsed[listKey];
  const fetchedAt = parseTime(parsed['fetchedAt']);
  if (!Array.isArray(list) || Number.isNaN(fetchedAt)) throw new FileFormatError(NOT_A_SNAPSHOT);
  return { fetchedAt, items: list as unknown[] };
}

/**
 * The Public age bucket of a date, as of `now`: `week` up to TRACKER_AGE_DAYS[0] days (edges inclusive), then month,
 * quarter, year, and `older`. A date that cannot be read is `other`; one after `now` (clock skew) counts as today.
 */
export function ageBucket(now: number, date: unknown): string {
  const then = parseTime(date);
  if (Number.isNaN(then)) return AGE_DICTIONARY[0] ?? 'other';
  const days = Math.max(0, (now - then) / DAY_MS);
  const i = TRACKER_AGE_DAYS.findIndex((edge) => days <= edge);
  return AGE_DICTIONARY[i === -1 ? AGE_DICTIONARY.length - 1 : i + 1] ?? 'other';
}

/** A dictionary entry for `value` (lower-cased), or the dictionary's first entry (`other`) when it is not listed. */
export function entryOf(dictionary: readonly string[] | undefined, value: unknown): string {
  const other = dictionary?.[0] ?? 'other';
  const lower = typeof value === 'string' ? value.toLowerCase() : '';
  return dictionary !== undefined && lower !== other && dictionary.includes(lower) ? lower : other;
}

export const textOf = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : v === null || v === undefined ? undefined : JSON.stringify(v);

/** Oldest first; records with no readable date last; ties by numeric id, so the order never depends on the fetch order. */
export function byAge<T extends { created: number; id: number }>(items: readonly T[]): T[] {
  const key = (n: number): number => (Number.isNaN(n) ? Number.POSITIVE_INFINITY : n);
  return [...items].sort((a, b) => key(a.created) - key(b.created) || key(a.id) - key(b.id));
}
