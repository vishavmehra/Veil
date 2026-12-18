// AT-12 across two fake sites, through the supplier's real browser flow (`sendVerifiedDate`: snapshot, plan, ladder,
// witness, prove, commit, submit) and the customer's real verification path. The prover and the Groth16 check are the
// fakes the harness gives; the same flow with the real prover and the production verifier is
// `test/circuits/backend.verify.test.ts`. What this adds to the existing schedule tests: the exact statement the linked
// issue carries (what the date does and does not mean), that the page "what this proves" carries the same limits, and
// that a proof the customer cannot verify leaves nothing on the linked issue.
import { COST_BOUND_BITS, LADDER_DAYS } from '@veil/core';
import { describe, expect, it } from 'vitest';
import { boundComment } from '../../src/text';
import { loadAccount } from '../../src/state/ledger';
import { GUARANTEE_IDS, LIMIT_IDS, t } from '../../static/shared/copy';
import { receivedBounds } from '../../static/shared/received-bounds';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { call } from '../backend/harness';
import { DATE_ISSUE, fakeProve, invokeOn, MILESTONE, pairForDates } from './support';

describe('AT-12: a verified date, and the statement of what it does and does not prove', () => {
  it('the supplier proves, the customer verifies, and the linked issue carries the date and the full statement', async () => {
    const { sup, cust, orgSup, orgCust } = await pairForDates();
    const steps: string[] = [];
    const result = await sendVerifiedDate(invokeOn(sup), fakeProve, orgCust, MILESTONE, (s) => steps.push(s));
    expect(result).toEqual({ kind: 'sent', boundDays: 5 }); // 3 + 2 working days, the smallest ladder step that fits
    expect(LADDER_DAYS).toContain(5);
    expect(steps).toEqual(['snapshot', 'planning', 'proving', 'submitting']);

    // The customer holds a verified bound for its own linked issue, listed in its Inspector.
    const rows = (await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null })).items;
    expect(receivedBounds(rows).map((b) => `${b.issueKey}:${b.days}`)).toEqual([`${DATE_ISSUE}:5`]);
    expect(rows.find((c) => c.kind === 'proof')?.costBits).toBe(COST_BOUND_BITS);

    // The linked issue shows the bound and the statement, word for word the approved copy (and nothing more).
    expect(cust.platform.jira.comments).toHaveLength(1);
    const comment = cust.platform.jira.comments[0];
    expect(comment?.key).toBe(DATE_ISSUE);
    const asOf = new Date(sup.clock.now).toISOString().slice(0, 10);
    expect(comment?.text).toBe(boundComment(5, asOf));
    for (const must of ['within 5 working days', 'Assumes tasks can run in parallel', 'not a delivery guarantee', 'not production-secure']) {
      expect(comment?.text, must).toContain(must);
    }
    for (const never of ['proves delivery', 'zero leakage', 'tamper-proof', 'guarantees delivery']) {
      expect(comment?.text.toLowerCase(), never).not.toContain(never);
    }

    // What the supplier paid, and that the customer paid nothing for receiving it.
    expect((await loadAccount(sup.deps, orgCust, `ticket:${DATE_ISSUE}`)).spentBits).toBe(COST_BOUND_BITS);
    expect((await loadAccount(cust.deps, orgSup, `ticket:${DATE_ISSUE}`)).spentBits).toBe(0);
  });

  it('the page "what this proves" states the same limits that travel with a date', () => {
    expect(GUARANTEE_IDS).toContain('gs.bound');
    for (const id of ['gs.limit.bound', 'gs.limit.parallel', 'gs.limit.setup', 'gs.limit.review'] as const) {
      expect(LIMIT_IDS, id).toContain(id);
    }
    expect(t('gs.limit.bound')).toContain('not a delivery guarantee');
    expect(t('gs.limit.parallel')).toContain('parallel');
    expect(t('gs.limit.setup')).toContain('not production-secure');
    expect(t('gs.bound')).not.toMatch(/guarantee[sd]? (the )?delivery/i);
  });

  it('a proof the customer cannot verify changes nothing on the linked issue or in the held dates', async () => {
    const { sup, cust, orgSup, orgCust } = await pairForDates();
    cust.verdict.ok = false; // the customer's Groth16 check says no
    const result = await sendVerifiedDate(invokeOn(sup), fakeProve, orgCust, MILESTONE);
    expect(result.kind).toBe('sent'); // the supplier's own check passes, and the customer's refusal is not reported back
    expect(cust.logs.some((l) => l.includes('proof.rejected'))).toBe(true);
    expect(cust.platform.jira.comments).toEqual([]);
    const rows = (await call(cust, 'inspector.timeline', { partner: orgSup, cursor: null })).items;
    expect(receivedBounds(rows)).toEqual([]);
    expect(rows.filter((c) => c.kind === 'proof')).toEqual([]);
  });
});
