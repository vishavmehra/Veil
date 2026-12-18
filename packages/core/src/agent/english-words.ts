// The small fixed vocabulary behind English-to-question drafting (agent/english.ts). Plain data and two helpers:
// nothing here reads a file, a record or a clock (I-1, P-8).

/** One word of the English, lower-cased, and whether it was written in capitals (GET, E_AUTH_EXPIRED). */
export interface Word {
  w: string;
  up: boolean;
}

export function tokenize(english: string): Word[] {
  return (english.match(/[A-Za-z0-9]+/g) ?? []).map((raw) => ({
    w: raw.toLowerCase(),
    up: /[A-Z]/.test(raw) && raw === raw.toUpperCase(),
  }));
}

/** A word may be written in the plural: "logins" is "login". `needUp` is set for dictionary entries written in capitals. */
export function wordIs(word: Word | undefined, token: string, needUp: boolean): boolean {
  if (word === undefined) return false;
  return (word.w === token || word.w === `${token}s` || word.w === `${token}es`) && (!needUp || word.up);
}

/** Words that carry no part of a question. Anything else left over is reported back to the person. */
export const STOP: ReadonlySet<string> = new Set(
  (
    'a an the is are was were be been being there any ever whether did do does done has have had having it its this that ' +
    'these those of in on at to for from by with and or but then how many much count counts number total request requests ' +
    'call calls line lines record records please show tell me us we i you my our happen happened happens happening occur ' +
    'occurred occurs exist exists existed get got which what when where who seen see saw found find still also only just ' +
    'status code http response responses return returned all some than as if so'
  ).split(' '),
);

/**
 * Words that change what a question means. If one of them is left over, no draft is made: dropping "not", "within" or
 * "after" would quietly answer a different question.
 */
export const STRICT: ReadonlySet<string> = new Set(
  (
    'after before following within not no never without except excluding nor neither isn aren wasn weren didn doesn don ' +
    'hasn haven same unchanged identical changed differ differs different'
  ).split(' '),
);

export const SAME_CUES: ReadonlySet<string> = new Set(['same', 'unchanged', 'identical', 'changed', 'differ', 'differs', 'different']);
export const COUNT_CUES: ReadonlySet<string> = new Set(['count', 'counts', 'number', 'total']);
export const ARTICLES: ReadonlySet<string> = new Set(['a', 'an', 'any', 'the', 'its', 'their', 'that']);
export const NEG_HEADER: ReadonlySet<string> = new Set(['without', 'no', 'missing', 'lacking', 'lacks']);
export const POS_HEADER: ReadonlySet<string> = new Set(['with', 'having', 'has', 'have', 'carrying', 'carries', 'sends', 'send', 'sent', 'containing', 'contains']);
/** Where a before/after clause ends, so the words after it go back to the main question. */
export const CLAUSE_END: ReadonlySet<string> = new Set(['and', 'but', 'with', 'where', 'that', 'which', 'for', 'because', 'then', 'while', 'when', 'if', 'also']);
export const ERROR_WORDS: ReadonlySet<string> = new Set(['error', 'errors', 'fail', 'fails', 'failed', 'failing', 'failure', 'failures']);
/** Dictionary entries that stand for "something else", not for a word a person would write. */
export const GENERIC: ReadonlySet<string> = new Set(['other', 'none']);
export const SLOWER: ReadonlySet<string> = new Set(['slower', 'longer', 'over', 'above', 'exceeding', 'exceeds', 'more']);
export const FASTER: ReadonlySet<string> = new Set(['faster', 'shorter', 'under', 'below', 'less']);
export const HEADER_ALIASES: Readonly<Record<string, string>> = { auth: 'authorization' };

/** Milliseconds per written unit. */
export const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  millisecond: 1,
  milliseconds: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
};
