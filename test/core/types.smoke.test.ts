import { describe, expect, it } from 'vitest';
import { ProbeError } from '@veil/core';
import type {
  Envelope,
  GateDecision,
  LedgerAccount,
  Partner,
  RefusalRule,
  TranscriptEntry,
  TypedProbe,
} from '@veil/core';

// The docs give ProbeError no shape (DOC-GAP in errors.ts). These tests fix the one this build chose.

describe('ProbeError', () => {
  it('carries the rule and detail and is an Error', () => {
    const err = new ProbeError('unknown-field', 'field "foo" is not in schema har/1');
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ProbeError);
    expect(err.name).toBe('ProbeError');
    expect(err.rule).toBe('unknown-field');
    expect(err.detail).toBe('field "foo" is not in schema har/1');
    expect(err.message).toBe('unknown-field: field "foo" is not in schema har/1');
  });

  it('accepts every RefusalRule from technical-doc §3.2', () => {
    const rules: RefusalRule[] = [
      'parse-error',
      'unknown-field',
      'no-output-shape',
      'too-many-outputs',
      'sealed-dependency',
      'no-declassifier',
      'budget-exceeded',
      'bad-signature',
      'rate-limit',
    ];
    expect(new Set(rules.map((r) => new ProbeError(r, '').rule)).size).toBe(9);
  });
});

// Compile-time smoke: these literals must type-check against the §3 shapes (tsc is the assertion).
describe('data model shapes (technical-doc §3)', () => {
  it('builds one value of each major shape', () => {
    const release: GateDecision = { kind: 'release', costBits: 1 };
    const refuse: GateDecision = { kind: 'refuse', rule: 'budget-exceeded', detail: 'over budget' };
    const typed: TypedProbe = {
      probe: {
        id: 'p1',
        text: 'from requests return exists() as bool',
        schemaId: 'har/1',
        sender: 'o1',
        sig: '',
      },
      ast: { source: 'requests', output: { kind: 'agg-bool', agg: { kind: 'exists' } } },
      resultLabel: 'secret',
      shape: { kind: 'bool' },
      declassifier: 'exists',
      costBits: 1,
    };
    const entry: TranscriptEntry = {
      n: 0,
      ticket: 'ACME-12',
      fileHash: '',
      probeId: 'p1',
      probeText: typed.probe.text,
      decision: release,
      prevHash: '0'.repeat(64),
      hash: '',
    };
    const account: LedgerAccount = {
      partner: 'o1',
      scope: 'ticket:ACME-12',
      budgetBits: 16,
      spentBits: 0,
      entries: [],
    };
    const partner: Partner = {
      id: 'o1',
      name: 'Acme',
      inboundUrl: 'https://example.invalid',
      signKey: '',
      sealKey: '',
      lastSeqIn: 0,
      lastSeqOut: 0,
      state: 'pending',
    };
    const envelope: Envelope = {
      v: 1,
      id: 'e1',
      from: 'o1',
      to: 'o2',
      seq: 0,
      type: 'probe',
      body: '',
      sig: '',
    };

    expect(refuse.kind).toBe('refuse');
    expect(entry.prevHash).toHaveLength(64);
    expect(account.spentBits).toBe(0);
    expect(partner.state).toBe('pending');
    expect(envelope.v).toBe(1);
  });
});
