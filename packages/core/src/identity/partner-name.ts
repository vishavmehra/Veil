// The display name an administrator gives a paired site (owner approval 2026-12-19 14:00 IST). Pure: no I/O.
// A name is a label on this site only. Nobody checks it, it is never sent to the partner and never signed (I-7); the
// fingerprint is what identifies a partner. So the rules here are about what can be shown safely, not about who the
// partner is: short, plain printable text, nothing that can hide, reorder or fake the characters around it.
import { PARTNER_NAME_MAX_CHARS } from '../config';

export type PartnerNameRefusal = 'too-long' | 'bad-characters';

export type CleanedPartnerName = { ok: true; name: string } | { ok: false; reason: PartnerNameRefusal };

// Letters, marks, numbers, punctuation, symbols and the plain space. That leaves out control characters, format
// characters (zero-width and right-to-left overrides), line and paragraph separators, every other kind of space,
// private-use and unassigned code points and lone surrogates.
const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]*$/u;

/**
 * Trims the name and folds runs of spaces into one. An empty result is allowed: it clears the name. Refuses a name with
 * a character outside printable text, then one longer than PARTNER_NAME_MAX_CHARS characters (not UTF-16 units).
 */
export function cleanPartnerName(raw: string): CleanedPartnerName {
  const name = raw.trim().replace(/ {2,}/g, ' ');
  if (!PRINTABLE.test(name)) return { ok: false, reason: 'bad-characters' };
  if (Array.from(name).length > PARTNER_NAME_MAX_CHARS) return { ok: false, reason: 'too-long' };
  return { ok: true, name };
}
