// P1 slip propagation, browser half (task p1-heartbeat-slip): a re-check that finds the same step sends nothing and a
// different step proves and sends; the supplier reads what it sent and what the daily check marked; the customer's aged line.
import { describe, expect, it } from 'vitest';
import { buildGraph, commit, HEARTBEAT_MS } from '@veil/core';
import type { Head, InclusionProof, PartnerList, SentBound } from '@veil/core';
import { poseidonChain } from '@veil/crypto';
import type { Invoke } from '../../static/shared/bridge';
import { t } from '../../static/shared/copy';
import { flowResultText } from '../../static/shared/demo-supplier';
import type { ProveFn } from '../../static/shared/prover';
import { isOverdue } from '../../static/shared/received-bounds';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import { refreshDueOf, sentBoundsOf } from '../../static/shared/site-reads';

const PARTNER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER = 'c'.repeat(32);
const head: Head = { org: PARTNER, size: 3, root: '123', at: '2026-12-18T09:00:00Z', sig: 'ab' };
const inclusion: InclusionProof = { seq: 2, size: 3, path: ['1', '2'] };
const plan = [
  { key: 'FIX-1', remainingDays: 3, blocks: ['FIX-2'] },
  { key: 'FIX-2', remainingDays: 4, blocks: ['FIX-3'] },
  { key: 'FIX-3', remainingDays: 0, blocks: [] },
]; // 7 working days: the ladder step is 7

function setup() {
  const graph = buildGraph(plan, 'FIX-3');
  if ('error' in graph) throw new Error(graph.error);
  const calls: { name: string; request: unknown }[] = [];
  const snapshot = { ...graph, snapshotId: 'snap2', salt: '4242', milestoneRef: '777' };
  const invoke: Invoke = (name, request) => {
    calls.push({ name, request });
    if (name === 'schedule.snapshot') return Promise.resolve(snapshot as never);
    if (name === 'schedule.commit') return Promise.resolve({ head, inclusion } as never);
    return Promise.resolve({ ok: true } as never);
  };
  const commitment = commit(poseidonChain, 4242n, 777n, graph.milestoneIdx, graph.tasks, graph.edges).toString();
  const prove: ProveFn = () =>
    Promise.resolve({ proof: { pi: 1 }, publicSignals: [commitment, '777', '2', '7'], circuitId: 'c'.repeat(64), verifiedHere: true, ms: 5 });
  const mustNotProve: ProveFn = () => Promise.reject(new Error('must not be called'));
  return { invoke, calls, prove, mustNotProve };
}

describe('a re-check with the step that was last sent', () => {
  it('finds the plan still fits: refreshes the record, proves nothing, sends nothing', async () => {
    const { invoke, calls, mustNotProve } = setup();
    const steps: string[] = [];
    const result = await sendVerifiedDate(invoke, mustNotProve, PARTNER, 'FIX-3', (s) => steps.push(s), { snapshotId: 'snap1', days: 7 });
    expect(result).toEqual({ kind: 'unchanged', boundDays: 7 });
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot', 'schedule.refresh']);
    expect(calls[1]?.request).toEqual({ snapshotId: 'snap1', unchanged: true });
    expect(steps).toEqual(['snapshot', 'planning']); // never reached proving or submitting
  });

  it('finds a different step: commits, proves and submits as a first send does', async () => {
    const { invoke, calls, prove } = setup();
    const result = await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3', undefined, { snapshotId: 'snap1', days: 5 });
    expect(result).toEqual({ kind: 'sent', boundDays: 7 });
    expect(calls.map((c) => c.name)).toEqual(['schedule.snapshot', 'schedule.commit', 'schedule.submit']);
  });

  it('with nothing sent before, behaves as before', async () => {
    const { invoke, calls, prove } = setup();
    expect(await sendVerifiedDate(invoke, prove, PARTNER, 'FIX-3')).toEqual({ kind: 'sent', boundDays: 7 });
    expect(calls.map((c) => c.name)).toContain('schedule.submit');
  });

  it('says in words that nothing was sent', () => {
    const text = flowResultText({ kind: 'unchanged', boundDays: 7 });
    expect(text).toBe(t('tx.bound.unchanged', { b: 7 }));
    expect(text).toContain('7');
    expect(text.toLowerCase()).toContain('nothing was sent');
  });
});

describe('what the supplier reads from partner.list', () => {
  const sent = (partner: string, milestone: string, due?: string): SentBound => ({
    partner,
    milestone,
    snapshotId: `s-${milestone}`,
    days: 5,
    sentAt: '2026-12-17T09:00:00.000Z',
    ...(due === undefined ? {} : { refreshDueSince: due }),
  });
  const list: PartnerList = {
    fingerprint: 'f',
    partners: [],
    sentBounds: [sent(PARTNER, 'SUP-3'), sent(PARTNER, 'SUP-9', '2026-12-18T09:00:00.000Z'), sent(OTHER, 'SUP-3', '2026-12-18T09:00:00.000Z')],
  };

  it('lists the bounds sent to one partner and the ones marked refresh due', () => {
    expect(sentBoundsOf(list, PARTNER).map((b) => b.milestone)).toEqual(['SUP-3', 'SUP-9']);
    expect(refreshDueOf(list, PARTNER).map((b) => b.milestone)).toEqual(['SUP-9']);
    expect(refreshDueOf(list, OTHER).map((b) => b.milestone)).toEqual(['SUP-3']);
  });

  it('is empty when the site has sent nothing', () => {
    expect(sentBoundsOf({ fingerprint: 'f', partners: [] }, PARTNER)).toEqual([]);
    expect(refreshDueOf({ fingerprint: 'f', partners: [] }, PARTNER)).toEqual([]);
  });
});

describe('the customer after one check period', () => {
  const at = '2026-12-17T09:00:00.000Z';
  const base = Date.parse(at);

  it('shows an aged date only once more than a period has passed since it was verified', () => {
    expect(isOverdue(at, base + HEARTBEAT_MS)).toBe(false);
    expect(isOverdue(at, base + HEARTBEAT_MS + 1)).toBe(true);
  });

  it('never calls an unreadable time overdue', () => {
    expect(isOverdue('', base + 10 * HEARTBEAT_MS)).toBe(false);
  });

  it('says only that the date has not been refreshed, not that the supplier is late', () => {
    const line = t('tx.bound.aged', { when: 'yesterday', partner: 'Acme', cadence: t('tx.bound.cadence.daily') });
    expect(line).toContain('Acme');
    expect(line.toLowerCase()).not.toMatch(/late|failed|overdue|broken/);
  });
});
