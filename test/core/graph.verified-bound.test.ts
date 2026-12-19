import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { LADDER_DAYS } from '../../packages/core/src/config';
import { verifiedBoundObject, type VerifiedBoundFacts } from '../../packages/core/src/graph/verified-bound';

const facts = (over: Partial<VerifiedBoundFacts> = {}): VerifiedBoundFacts => ({
  partner: 'a'.repeat(32),
  milestoneRef: '123456789012345678901234567890',
  boundDays: 10,
  issueKey: 'CUST-7',
  siteUrl: 'https://veil-dev.atlassian.net',
  verifiedAt: Date.UTC(2026, 11, 17, 9, 0, 0),
  verifiedAtIso: '2026-12-17T09:00:00.000Z',
  title: 'Veil verified date for CUST-7: within 10 working days',
  text: 'Veil: the supplier proved that a feasible plan reaches the milestone within 10 working days.',
  ...over,
});

const made = (over: Partial<VerifiedBoundFacts> = {}) => {
  const r = verifiedBoundObject(facts(over));
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r.object;
};

describe('verifiedBoundObject', () => {
  it('maps a verified bound to one document object', () => {
    expect(made()).toEqual({
      schemaVersion: '1.0',
      id: `veil:bound:${'a'.repeat(32)}:123456789012345678901234567890`,
      updateSequenceNumber: Date.UTC(2026, 11, 17, 9, 0, 0),
      displayName: 'Veil verified date for CUST-7: within 10 working days',
      url: 'https://veil-dev.atlassian.net/browse/CUST-7',
      createdAt: '2026-12-17T09:00:00.000Z',
      lastUpdatedAt: '2026-12-17T09:00:00.000Z',
      permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
      associations: {
        lastUpdatedAt: '2026-12-17T09:00:00.000Z',
        set: [{ associationType: 'issueIdOrKeys', values: ['CUST-7'] }],
      },
      'atlassian:document': {
        type: { category: 'DOCUMENT', mimeType: 'text/plain' },
        content: {
          mimeType: 'text/plain',
          text: 'Veil: the supplier proved that a feasible plan reaches the milestone within 10 working days.',
        },
      },
    });
  });

  it('has exactly these fields: no room for plan content (I-1)', () => {
    const o = made();
    expect(Object.keys(o).sort()).toEqual([
      'associations',
      'atlassian:document',
      'createdAt',
      'displayName',
      'id',
      'lastUpdatedAt',
      'permissions',
      'schemaVersion',
      'updateSequenceNumber',
      'url',
    ]);
    expect(Object.keys(o['atlassian:document']).sort()).toEqual(['content', 'type']);
  });

  it('keeps the same id for the same partner and milestone, so a newer proof replaces the older one', () => {
    const older = made({ verifiedAt: 1_000, verifiedAtIso: '1970-01-01T00:00:01.000Z' });
    const newer = made({ verifiedAt: 2_000, verifiedAtIso: '1970-01-01T00:00:02.000Z', boundDays: 14 });
    expect(newer.id).toBe(older.id);
    expect(newer.updateSequenceNumber).toBeGreaterThan(older.updateSequenceNumber);
  });

  it('gives another partner or another milestone another id', () => {
    const base = made().id;
    expect(made({ partner: 'b'.repeat(32) }).id).not.toBe(base);
    expect(made({ milestoneRef: '42' }).id).not.toBe(base);
  });

  it('strips a trailing slash from the site address', () => {
    expect(made({ siteUrl: 'https://veil-dev.atlassian.net/' }).url).toBe(
      'https://veil-dev.atlassian.net/browse/CUST-7',
    );
  });

  it('accepts every rung of the ladder and nothing else', () => {
    for (const days of LADDER_DAYS) expect(verifiedBoundObject(facts({ boundDays: days })).ok).toBe(true);
    for (const days of [0, 1, 4, 57, 10.5, -3, Number.NaN]) {
      expect(verifiedBoundObject(facts({ boundDays: days }))).toEqual({ ok: false, reason: 'bad-bound' });
    }
  });

  it('refuses input that is not what the proof path produces', () => {
    const refused = (over: Partial<VerifiedBoundFacts>) => {
      const r = verifiedBoundObject(facts(over));
      return r.ok ? 'accepted' : r.reason;
    };
    expect(refused({ partner: 'A'.repeat(32) })).toBe('bad-partner');
    expect(refused({ partner: 'a'.repeat(31) })).toBe('bad-partner');
    expect(refused({ milestoneRef: 'SUP-3' })).toBe('bad-milestone');
    expect(refused({ milestoneRef: '007' })).toBe('bad-milestone');
    expect(refused({ milestoneRef: '9'.repeat(81) })).toBe('bad-milestone');
    expect(refused({ issueKey: 'not a key' })).toBe('bad-issue');
    expect(refused({ issueKey: 'CUST-7/../x' })).toBe('bad-issue');
    expect(refused({ siteUrl: 'http://veil-dev.atlassian.net' })).toBe('bad-site-url');
    expect(refused({ siteUrl: 'https://user:pw@veil-dev.atlassian.net' })).toBe('bad-site-url');
    expect(refused({ siteUrl: 'https://veil-dev.atlassian.net/a b' })).toBe('bad-site-url');
    expect(refused({ verifiedAt: -1 })).toBe('bad-time');
    expect(refused({ verifiedAt: 1.5 })).toBe('bad-time');
    expect(refused({ verifiedAtIso: '' })).toBe('bad-time');
    expect(refused({ title: '' })).toBe('bad-text');
    expect(refused({ text: '   ' })).toBe('bad-text');
    expect(refused({ title: 'x'.repeat(300) })).toBe('bad-text');
    expect(refused({ text: 'x'.repeat(5000) })).toBe('bad-text');
  });

  it('does not change its input', () => {
    const f = Object.freeze(facts());
    expect(verifiedBoundObject(f).ok).toBe(true);
  });

  it('every string in the object is a constant or comes from the facts (I-1)', async () => {
    const consts = new Set(['1.0', 'ATLASSIAN_WORKSPACE', 'DOCUMENT', 'issueIdOrKeys', 'text/plain']);
    const leaves = (v: unknown): string[] =>
      typeof v === 'string'
        ? [v]
        : Array.isArray(v)
          ? v.flatMap(leaves)
          : typeof v === 'object' && v !== null
            ? Object.values(v).flatMap(leaves)
            : [];
    await fc.assert(
      fc.property(
        fc.constantFrom(...LADDER_DAYS),
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        fc.stringMatching(/^[1-9][0-9]{0,40}$/),
        fc.stringMatching(/^[A-Z]{2,6}-[1-9][0-9]{0,5}$/),
        fc.string({ minLength: 1, maxLength: 200 }).filter((s) => s.trim() !== ''),
        (boundDays, verifiedAt, milestoneRef, issueKey, text) => {
          const f = facts({ boundDays, verifiedAt, milestoneRef, issueKey, text });
          const r = verifiedBoundObject(f);
          if (!r.ok) return false;
          const allowed = new Set([
            ...consts,
            r.object.id,
            f.verifiedAtIso,
            f.title,
            text,
            issueKey,
            r.object.url,
          ]);
          return leaves(r.object).every((s) => allowed.has(s));
        },
      ),
    );
  });
});
