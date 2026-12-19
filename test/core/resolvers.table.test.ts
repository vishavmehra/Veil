import { describe, expect, expectTypeOf, it } from 'vitest';
import { RESOLVER_NAMES } from '../../packages/core/src/api/resolvers';
import type {
  AgentProviderName,
  AgentStandby,
  AnswerItem,
  Crossing,
  CrossingPage,
  InboxItem,
  PartnerList,
  PolicyView,
  ResolverName,
  RowEntry,
  ResolverRequest,
  ResolverResponse,
  ResolverTable,
} from '../../packages/core/src/api/resolvers';
import type { Answer, AnswerValue, TranscriptEntry } from '../../packages/core/src/types/answer';
import type { Label } from '../../packages/core/src/types/labels';
import type { LedgerAccount, LedgerEntry } from '../../packages/core/src/types/ledger';
import type { Head, InclusionProof } from '../../packages/core/src/types/log';
import type { OrgId, Partner } from '../../packages/core/src/types/partner';
import type { GateDecision, Probe } from '../../packages/core/src/types/probe';
import type { BoundCircuit, BoundProof, Edge, Task } from '../../packages/core/src/types/schedule';

// D-40: the P0 resolver table of technical-doc §4.1 lives in code. The contract test that checks request
// types for file bytes, records and opaque values imports this table.

const EXPECTED: string[] = [
  'agent.claim',
  'agent.next',
  'answers.list',
  'gate.decide',
  'gate.getPolicy',
  'gate.recordAnswer',
  'gate.setPolicy',
  'inspector.close',
  'inspector.entry',
  'inspector.export',
  'inspector.exportSigned',
  'inspector.timeline',
  'ledger.get',
  'ledger.setBudget',
  'log.disclose',
  'log.events',
  'log.export',
  'log.head',
  'log.processProof',
  'partner.confirm',
  'partner.invite',
  'partner.join',
  'partner.list',
  'partner.remove',
  'partner.setName',
  'probe.askCheaper',
  'probe.inbox',
  'probe.send',
  'schedule.commit',
  'schedule.exportDate',
  'schedule.refresh',
  'schedule.request',
  'schedule.snapshot',
  'schedule.submit',
];

describe('RESOLVER_NAMES', () => {
  it('lists exactly the twenty P0 resolvers of technical-doc §4.1, the two added on 2026-12-17 with owner approval, `log.processProof` (P2, 2026-12-18), the three of P1 single-event disclosure (D-65; `log.disclose` owner approved 2026-12-18) and the three added for signed export and closing, `agent.claim` (P1 item 11, 2026-12-18), `probe.askCheaper` (least-disclosure request, owner approved 2026-12-18) `inspector.entry` (live check 3, N1, 2026-12-19) `partner.remove` (live check 3, N4, 2026-12-19) and `partner.setName` (display name, owner approved 2026-12-19 14:00 IST), once each', () => {
    expect([...RESOLVER_NAMES].sort()).toEqual(EXPECTED);
    expect(new Set(RESOLVER_NAMES).size).toBe(RESOLVER_NAMES.length);
  });

  it('uses the area.verb form', () => {
    for (const name of RESOLVER_NAMES) expect(name).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
  });

  it('cannot be extended at run time', () => {
    expect(Object.isFrozen(RESOLVER_NAMES)).toBe(true);
  });

  it('is the key set of the table type', () => {
    expectTypeOf<ResolverName>().toEqualTypeOf<keyof ResolverTable>();
    expectTypeOf(RESOLVER_NAMES).toEqualTypeOf<readonly ResolverName[]>();
  });
});

describe('request and response types', () => {
  it('gate.decide', () => {
    expectTypeOf<ResolverRequest<'gate.decide'>>().toEqualTypeOf<{ probe: Probe; scope: string }>();
    expectTypeOf<ResolverResponse<'gate.decide'>>().toEqualTypeOf<GateDecision>();
  });

  it('gate.recordAnswer takes a bounded answer value, never text or a record', () => {
    // The owner's other decision, withholding the probe, is the same resolver without a value (D-38).
    expectTypeOf<ResolverRequest<'gate.recordAnswer'>>().toEqualTypeOf<
      { probeId: string; value: AnswerValue; tick: number; fileHash: string } | { probeId: string; withhold: true }
    >();
    expectTypeOf<ResolverResponse<'gate.recordAnswer'>>().toEqualTypeOf<{ ok: boolean }>();
    const base = { probeId: 'p', tick: 1, fileHash: 'f' };
    const ok: ResolverRequest<'gate.recordAnswer'> = { ...base, value: [0, 1] };
    const withheld: ResolverRequest<'gate.recordAnswer'> = { probeId: 'p', withhold: true };
    // @ts-expect-error only the literal true withholds
    const notWithheld: ResolverRequest<'gate.recordAnswer'> = { probeId: 'p', withhold: false };
    // @ts-expect-error a string cannot be an answer
    const text: ResolverRequest<'gate.recordAnswer'> = { ...base, value: 'secret' };
    // @ts-expect-error a record row cannot be an answer
    const row: ResolverRequest<'gate.recordAnswer'> = { ...base, value: { status: 200 } };
    // @ts-expect-error no extra payload fields
    const extra: ResolverRequest<'gate.recordAnswer'> = { ...base, value: 1, rows: [] };
    expect([ok, withheld, notWithheld, text, row, extra]).toHaveLength(6);
  });

  it('probe.send and probe.inbox (D-38: inbox returns each probe with its decision)', () => {
    expectTypeOf<ResolverRequest<'probe.send'>>().toEqualTypeOf<{
      partner: OrgId;
      text: string;
      schemaId: string;
      scope: string;
    }>();
    expectTypeOf<ResolverResponse<'probe.send'>>().toEqualTypeOf<{ probeId: string }>();
    // `settled` (live-check bug 9): asked for, the list also holds questions already answered, withheld or expired.
    expectTypeOf<ResolverRequest<'probe.inbox'>>().toEqualTypeOf<{ scope: string; settled?: boolean }>();
    type Item = { probe: Probe; decision: GateDecision; settled?: 'answered' | 'withheld' | 'expired' };
    expectTypeOf<ResolverResponse<'probe.inbox'>>().toEqualTypeOf<Item[]>();
    expectTypeOf<InboxItem>().toEqualTypeOf<Item>();
  });

  it('answers.list', () => {
    expectTypeOf<ResolverRequest<'answers.list'>>().toEqualTypeOf<{ scope: string }>();
    expectTypeOf<ResolverResponse<'answers.list'>>().toEqualTypeOf<AnswerItem[]>();
    expectTypeOf<AnswerItem>().toExtend<Answer>(); // an answer, and the text of its probe
    expectTypeOf<AnswerItem['probeText']>().toEqualTypeOf<string>();
  });

  it('gate.setPolicy carries optional label overrides (D-28)', () => {
    expectTypeOf<ResolverRequest<'gate.setPolicy'>>().toEqualTypeOf<{
      scope: string;
      schemaId: string;
      budgetBits: number;
      labelOverrides?: Record<string, Label>;
    }>();
    expectTypeOf<ResolverResponse<'gate.setPolicy'>>().toEqualTypeOf<{ ok: boolean }>();
    const without: ResolverRequest<'gate.setPolicy'> = { scope: 's', schemaId: 'har/1', budgetBits: 16 };
    const withOverrides: ResolverRequest<'gate.setPolicy'> = {
      scope: 's',
      schemaId: 'har/1',
      budgetBits: 16,
      labelOverrides: { 'header.x-id': 'secret' },
    };
    type Overrides = NonNullable<ResolverRequest<'gate.setPolicy'>['labelOverrides']>;
    // @ts-expect-error an override must be a label
    const bad: Overrides = { a: 'top' };
    expect([without, withOverrides, bad]).toHaveLength(3);
  });

  it('gate.getPolicy reads what gate.setPolicy writes', () => {
    expectTypeOf<ResolverRequest<'gate.getPolicy'>>().toEqualTypeOf<{ scope: string }>();
    expectTypeOf<ResolverResponse<'gate.getPolicy'>>().toEqualTypeOf<PolicyView>();
    expectTypeOf<PolicyView>().toEqualTypeOf<{
      saved: boolean;
      schemaId: string;
      budgetBits: number;
      labelOverrides: Record<string, Label>;
    }>();
  });

  it('ledger.get and ledger.setBudget', () => {
    expectTypeOf<ResolverRequest<'ledger.get'>>().toEqualTypeOf<{ partner: OrgId; scope: string }>();
    expectTypeOf<ResolverResponse<'ledger.get'>>().toEqualTypeOf<LedgerAccount>();
    expectTypeOf<ResolverRequest<'ledger.setBudget'>>().toEqualTypeOf<{
      partner: OrgId;
      scope: string;
      budgetBits: number;
    }>();
    expectTypeOf<ResolverResponse<'ledger.setBudget'>>().toEqualTypeOf<LedgerEntry>();
  });

  it('schedule.request, schedule.refresh and schedule.submit', () => {
    expectTypeOf<ResolverRequest<'schedule.request'>>().toEqualTypeOf<{
      partner: OrgId;
      issueKey: string;
      milestoneRef: string;
    }>();
    expectTypeOf<ResolverResponse<'schedule.request'>>().toEqualTypeOf<{ ok: boolean }>();
    expectTypeOf<ResolverRequest<'schedule.refresh'>>().toEqualTypeOf<{
      snapshotId: string;
      unchanged: true;
    }>();
    expectTypeOf<ResolverResponse<'schedule.refresh'>>().toEqualTypeOf<{ ok: boolean }>();
    expectTypeOf<ResolverRequest<'schedule.submit'>>().toEqualTypeOf<{ partner: OrgId; proof: BoundProof }>();
    expectTypeOf<ResolverResponse<'schedule.submit'>>().toEqualTypeOf<{ ok: boolean }>();
  });

  it('schedule.commit takes the snapshot id only (D-31)', () => {
    expectTypeOf<ResolverRequest<'schedule.commit'>>().toEqualTypeOf<{ snapshotId: string }>();
    expectTypeOf<ResolverResponse<'schedule.commit'>>().toEqualTypeOf<{
      head: Head;
      inclusion: InclusionProof;
    }>();
    // @ts-expect-error the browser no longer supplies a commitment (D-31)
    const withCommitment: ResolverRequest<'schedule.commit'> = { snapshotId: 's', commitment: '1' };
    expect(withCommitment).toBeDefined();
  });

  it('schedule.snapshot takes a milestone and returns the witness data, salt and milestone binding (D-31)', () => {
    expectTypeOf<ResolverRequest<'schedule.snapshot'>>().toEqualTypeOf<{ milestone: string }>();
    expectTypeOf<ResolverResponse<'schedule.snapshot'>>().toEqualTypeOf<{
      tasks: Task[];
      edges: Edge[];
      snapshotId: string;
      salt: string;
      milestoneRef: string;
      milestoneIdx: number;
      circuit?: BoundCircuit; // P1 item 3: the circuit the plan was committed for; absent means 'parallel'
      keys?: string[]; // P2 what-if ladder: the issue key of each task, for the supplier's own screen
    }>();
  });

  it('inspector and log resolvers', () => {
    expectTypeOf<ResolverRequest<'inspector.export'>>().toEqualTypeOf<{ partner: OrgId; scope: string }>();
    expectTypeOf<ResolverResponse<'inspector.export'>>().toEqualTypeOf<TranscriptEntry[]>();
    expectTypeOf<ResolverRequest<'inspector.timeline'>>().toEqualTypeOf<{
      partner: OrgId;
      cursor: string | null;
      scope?: string; // live-check bug 11: one ticket's rows
    }>();
    expectTypeOf<ResolverResponse<'inspector.timeline'>>().toEqualTypeOf<CrossingPage>();
    expectTypeOf<CrossingPage['items']>().toEqualTypeOf<Crossing[]>();
    // Live check 3, N1: one row's text by its id. The owner gets the transcript entry; the asking site gets what it sent.
    expectTypeOf<ResolverRequest<'inspector.entry'>>().toEqualTypeOf<{ partner: OrgId; ref: string }>();
    expectTypeOf<ResolverResponse<'inspector.entry'>>().toEqualTypeOf<RowEntry>();
    expectTypeOf<RowEntry>().toEqualTypeOf<{
      ticket?: string;
      entry?: TranscriptEntry;
      sent?: { probeText: string; answer?: AnswerValue };
    }>();
    expectTypeOf<ResolverResponse<'log.head'>>().toEqualTypeOf<Head>();
    // `{}` request: nothing can be passed.
    const none: ResolverRequest<'log.head'> = {};
    // @ts-expect-error log.head takes no fields
    const some: ResolverRequest<'log.head'> = { anything: 1 };
    expect([none, some]).toHaveLength(2);
  });

  it('partner and agent resolvers', () => {
    expectTypeOf<ResolverRequest<'partner.join'>>().toEqualTypeOf<{ code: string; inboundUrl: string }>();
    // `domain` (P1 domain-bound identity): the partner's domain, for the lookup that replaces the fingerprint comparison.
    expectTypeOf<ResolverRequest<'partner.confirm'>>().toEqualTypeOf<{ partner: OrgId; domain?: string }>();
    expectTypeOf<ResolverResponse<'partner.join'>>().toEqualTypeOf<Partner>();
    expectTypeOf<ResolverResponse<'partner.confirm'>>().toEqualTypeOf<Partner>();
    expectTypeOf<ResolverRequest<'partner.list'>>().toEqualTypeOf<Record<string, never>>();
    expectTypeOf<ResolverResponse<'partner.list'>>().toEqualTypeOf<PartnerList>();
    // Live check 3, N4: an administrator removes a partner by its id; the reply is the partner record, now suspended.
    expectTypeOf<ResolverRequest<'partner.remove'>>().toEqualTypeOf<{ partner: OrgId }>();
    expectTypeOf<ResolverResponse<'partner.remove'>>().toEqualTypeOf<Partner>();
    // 2026-12-19: an administrator gives a paired site a display name ('' clears it); the reply is the row `partner.list` shows now.
    expectTypeOf<ResolverRequest<'partner.setName'>>().toEqualTypeOf<{ partner: OrgId; name: string }>();
    expectTypeOf<ResolverResponse<'partner.setName'>>().toEqualTypeOf<PartnerList['partners'][number]>();
    // A partner row has no key, no address and no counter: only what people compare and what the budget shows.
    expectTypeOf<keyof PartnerList['partners'][number]>().toEqualTypeOf<
      'id' | 'name' | 'fingerprint' | 'state' | 'budget'
    >();
    // P1 item 11: the model route of English-to-claim. The request is a sentence and a schema id; the reply is a draft that
    // passed the checker, if any, and which provider was asked.
    expectTypeOf<ResolverRequest<'agent.claim'>>().toEqualTypeOf<{ english: string; schemaId: string }>();
    expectTypeOf<ResolverResponse<'agent.claim'>>().toEqualTypeOf<{ draft?: string; provider: AgentProviderName }>();
    // Least-disclosure request (owner approved 2026-12-18): the browser names a question; the backend picks the form.
    expectTypeOf<ResolverRequest<'probe.askCheaper'>>().toEqualTypeOf<{ probeId: string; scope: string }>();
    expectTypeOf<ResolverResponse<'probe.askCheaper'>>().toEqualTypeOf<{ text: string; costBits: number }>();
    expectTypeOf<ResolverRequest<'agent.next'>>().toEqualTypeOf<{ scope: string; schemaId?: string }>();
    expectTypeOf<ResolverResponse<'agent.next'>>().toEqualTypeOf<
      | { probeText: string; provider: AgentProviderName; standby?: AgentStandby }
      | { diagnosis: string; provider: AgentProviderName; standby?: AgentStandby }
    >();
    // p0-model-provider: `standby` is a provider name and never `none`; it carries no key, model id or prompt.
    expectTypeOf<AgentStandby>().toEqualTypeOf<'claude' | 'nebius' | 'meta' | 'rovo'>();
    expectTypeOf<AgentProviderName>().toEqualTypeOf<'none' | 'claude' | 'nebius' | 'meta' | 'rovo'>();
  });
});
