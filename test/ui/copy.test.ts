// Copy guards (I-7, design-doc §22 rule 4, glossary §11, Pillar 6): no overclaim and no jargon in any string,
// the approved statements are intact, and the page that lists them has all of them in the approved order.
import { describe, expect, it } from 'vitest';
import { COPY, GUARANTEE_IDS, LIMIT_IDS, PAGE_COPY, t, VERIFIER_COPY } from '../../static/shared/copy';
import type { AnyCopyId } from '../../static/shared/copy';

// Every shipped string: the app's, the Veil page's own (PAGE_COPY) and the open verifier page's (kept apart so the panel and the other bundles leave them out).
const entries = Object.entries({ ...COPY, ...PAGE_COPY, ...VERIFIER_COPY }) as [AnyCopyId, string][];

const BANNED_CLAIMS = ['zero leakage', 'proves delivery', 'tamper-proof', 'never leaks', 'cannot leak', 'trustless', 'blockchain', '100% safe'];
// Wording that rounds a claim up (I-7, design-doc §22 rule 4, glossary §11, content.md §6.2). Applies to every string,
// the owner-approved `gs.*` statements included: they must already be free of it.
const OVERCLAIMS: readonly [RegExp, string][] = [
  [/zero[- ]leak|no leakage|leak[- ]?proof|never leaks?|can(?:no|')t leak/i, 'absolute leakage claim'],
  [/proves? delivery|proof of delivery|delivery (?:is )?guaranteed/i, 'delivery claim'],
  [/tamper[- ]?proof/i, '"tamper-proof"'],
  [/\bguarantee[sd]\b/i, '"guarantees" or "guaranteed"'], // the noun is allowed only as "not a delivery guarantee"
  [/(?<!production-)\bsecure[ds]?\b|\bsecurely\b/i, '"secure" on its own'], // "not production-secure" is the one allowed use
  [/\bsafe(?:ly|r|st)?\b/i, '"safe"'],
  [/\b100\s?%/, '"100%"'],
  [/\b(?:un|im)(?:hackable|breakable|beatable)\b|\bbulletproof\b|\bmilitary[- ]grade\b/i, 'absolute strength claim'],
  // True when the file is first read, false once an answer is released: the file stays, answers cross.
  [/\bnothing (?:has |ever |will )?(?:left|leaves)\b/i, '"nothing has left"'],
];
// Pillar 6: these words are for the technical page only, never for a panel.
const JARGON = /\b(circuit|witness|merkle|zero-knowledge|snark|groth16)\b/i;

describe('copy.ts', () => {
  it('contains none of the banned claim phrases', () => {
    for (const [id, text] of entries) {
      for (const phrase of BANNED_CLAIMS) expect(text.toLowerCase(), `${id} says "${phrase}"`).not.toContain(phrase);
    }
  });

  it('contains no wording that rounds a claim up (I-7)', () => {
    for (const [id, text] of entries) {
      for (const [pattern, what] of OVERCLAIMS) expect(text, `${id}: ${what}`).not.toMatch(pattern);
    }
  });

  it('flags each overclaim pattern on a sample, so the patterns themselves are tested', () => {
    const samples = [
      'Zero leakage', 'No leakage', 'It never leaks', 'Data cannot leak', 'Proves delivery', 'Delivery is guaranteed',
      'Tamper proof history', 'Veil guarantees this', 'A secure link', 'Securely stored', 'Your data is safe', '100% private',
      'Unhackable', 'Nothing has left your browser', 'Nothing leaves this device',
    ];
    for (const s of samples) expect(OVERCLAIMS.some(([p]) => p.test(s)), s).toBe(true);
    const fine = ['Development setup — not production-secure.', 'This is not a delivery guarantee.', 'The file has not left your browser.'];
    for (const s of fine) expect(OVERCLAIMS.some(([p]) => p.test(s)), s).toBe(false);
  });

  it('puts "not production-secure" on every string that describes a proof (design-doc §22 rule 5)', () => {
    for (const [id, text] of entries) {
      if (/\bproved\b|\bproof\b/i.test(text)) expect(text, id).toContain('not production-secure');
    }
  });

  it('repeats the parallel and setup lines unshortened in the Jira comment (§12.5, §22 rule 5)', () => {
    expect(COPY['tx.bound.comment']).toContain(COPY['tx.bound.parallel']);
    expect(COPY['tx.bound.comment']).toContain(COPY['tx.bound.setup']);
    expect(COPY['tx.bound.comment']).toContain('not a delivery guarantee');
  });

  // P1 item 3: a date from the staffed circuit says what that circuit shows and does not show, and nothing else differs.
  it('repeats the staffed lines and the setup line unshortened in the staffed Jira comments, in place of the parallel line', () => {
    const swapped = (text: string): string => text.replace(COPY['tx.bound.parallel'], `${COPY['tx.bound.staffed']} ${COPY['tx.bound.staffed.not']}`);
    expect(COPY['tx.bound.comment.staffed']).toBe(swapped(COPY['tx.bound.comment']));
    expect(COPY['tx.bound.comment.changed.staffed']).toBe(swapped(COPY['tx.bound.comment.changed']));
    for (const id of ['tx.bound.comment.staffed', 'tx.bound.comment.changed.staffed'] as const) {
      expect(COPY[id], id).toContain(COPY['tx.bound.staffed']);
      expect(COPY[id], id).toContain(COPY['tx.bound.staffed.not']);
      expect(COPY[id], id).toContain(COPY['tx.bound.setup']);
      expect(COPY[id], id).toContain('not a delivery guarantee');
      expect(COPY[id], id).not.toContain('parallel');
    }
    // What the staffed circuit does not show is said wherever it is described.
    for (const what of ['assignees are right', 'unassigned tasks', 'work to the plan']) {
      expect(COPY['tx.bound.staffed.not'], what).toContain(what);
      expect(COPY['gs.limit.parallel'], what).toContain(what);
    }
  });

  it('says the file stays in the browser, never that nothing has left it', () => {
    expect(COPY['tx.portal.summary']).toContain('The file has not left your browser');
    expect(COPY['tx.insp.drawer.reveals']).not.toMatch(/nothing else/i);
  });

  it('keeps cryptography jargon out of every string (Pillar 6)', () => {
    for (const [id, text] of entries) expect(text, id).not.toMatch(JARGON);
  });

  it('never calls the verified date a guarantee of delivery', () => {
    for (const [id, text] of entries) {
      if (/guarantee/i.test(text)) expect(text, id).toMatch(/not a delivery guarantee/i);
    }
  });

  it('states the development setup limit exactly, wherever a proof is described', () => {
    expect(COPY['tx.bound.setup']).toBe('Development setup — not production-secure.');
    expect(COPY['gs.limit.setup']).toContain('not production-secure');
  });

  it('has the approved guarantee and limit statements, in order, on the "what this proves" page', () => {
    expect([...GUARANTEE_IDS]).toEqual([
      'gs.local', 'gs.gated', 'gs.public-noninterference', 'gs.bounded', 'gs.sealed',
      'gs.decision', 'gs.inspector', 'gs.history', 'gs.bound', 'gs.agent',
    ]);
    // Every gs.* string is on the page: none is written and then forgotten.
    const listed = new Set<string>([...GUARANTEE_IDS, ...LIMIT_IDS]);
    for (const [id] of entries) if (id.startsWith('gs.')) expect(listed.has(id), id).toBe(true);
  });

  it('lists "withheld" as a residual channel (D-30)', () => {
    expect(COPY['gs.limit.withheld']).toContain('withheld');
    expect(COPY['tx.status.withheld']).toContain('Withheld');
  });

  it('interpolates numbers instead of typing them, and leaves a gap visible', () => {
    expect(t('tx.panel.budget', { s: 3, b: 16 })).toBe('3 of 16 used');
    expect(t('gs.bounded', { b: 16 })).toContain('2^16');
    expect(t('tx.panel.budget', { s: 3 })).toContain('{b}');
  });

  it('keeps every sentence on a primary surface short', () => {
    for (const [id, text] of entries) {
      if (id.startsWith('gs.')) continue; // owner-approved wording, kept verbatim
      for (const sentence of text.split(/(?<=[.!?])\s+/)) {
        expect(sentence.split(/\s+/).length, `${id}: ${sentence}`).toBeLessThan(26);
      }
    }
  });
});
