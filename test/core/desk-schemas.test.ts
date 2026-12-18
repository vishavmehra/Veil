// P2 other support desks: the labels of `zendesk-tickets/1`, `freshdesk-tickets/1` and `servicenow-incidents/1`, and what
// the unchanged gate does with them. The label table is pinned here so that a change to a default is a visible diff
// (a change is a new schema id, constraints §1). Pure data: nothing here reads a file.
import { describe, expect, it } from 'vitest';
import { DESK_MAX_RECORDS, TRACKER_MAX_RECORDS } from '../../packages/core/src/config';
import { decide } from '../../packages/core/src/gate/decide';
import { lookupField } from '../../packages/core/src/gate/schema';
import {
  CONFLUENCE_PAGES_SCHEMA,
  DESK_SCHEMA_IDS,
  FRESHDESK_TICKETS_SCHEMA,
  HAR_SCHEMA,
  JIRA_ISSUES_SCHEMA,
  LINES_SCHEMA,
  SCHEMAS,
  SERVICENOW_INCIDENTS_SCHEMA,
  TRACKER_SCHEMA_IDS,
  ZENDESK_TICKETS_SCHEMA,
} from '../../packages/core/src/schemas';
import type { Label, Schema } from '../../packages/core/src/types/labels';
import type { LedgerAccount } from '../../packages/core/src/types/ledger';
import type { GateDecision } from '../../packages/core/src/types/probe';

const SENDER = 'a'.repeat(32);
const account = (scope: string, budgetBits: number): LedgerAccount => ({
  partner: SENDER,
  scope,
  budgetBits,
  spentBits: 0,
  entries: [],
});
const ask = (schema: Schema, text: string): GateDecision =>
  decide(
    { id: 'p1', text, schemaId: schema.id, sender: SENDER, sig: '' },
    schema,
    { ticket: account('ticket:DESK-1', 16), relationship: account('relationship', 64) },
    () => true,
  );

interface Desk {
  schema: Schema;
  prefix: string;
  public: string[];
  secret: string[];
  sealed: string[];
  /** A Public, a Secret and a Sealed field a probe can name, for the gate tests. */
  probe: { public: string; publicValue: string; secret: string; sealed: string };
}

const DESKS: Desk[] = [
  {
    schema: ZENDESK_TICKETS_SCHEMA,
    prefix: 'zd_',
    public: ['zd_status', 'zd_priority', 'zd_type', 'zd_channel', 'zd_created_age', 'zd_updated_age', 'zd_has_assignee'],
    secret: ['zd_requester', 'zd_assignee', 'zd_organization', 'zd_group'],
    sealed: ['zd_subject', 'zd_description', 'zd_tags', 'zd_custom.*'],
    probe: { public: 'zd_status', publicValue: 'open', secret: 'zd_assignee', sealed: 'zd_subject' },
  },
  {
    schema: FRESHDESK_TICKETS_SCHEMA,
    prefix: 'fd_',
    public: ['fd_status', 'fd_priority', 'fd_source', 'fd_created_age', 'fd_updated_age', 'fd_has_responder', 'fd_escalated'],
    secret: ['fd_type', 'fd_requester', 'fd_responder', 'fd_company', 'fd_group'],
    sealed: ['fd_subject', 'fd_description', 'fd_tags', 'fd_custom.*'],
    probe: { public: 'fd_status', publicValue: 'open', secret: 'fd_responder', sealed: 'fd_description' },
  },
  {
    schema: SERVICENOW_INCIDENTS_SCHEMA,
    prefix: 'sn_',
    public: ['sn_state', 'sn_priority', 'sn_impact', 'sn_urgency', 'sn_channel', 'sn_created_age', 'sn_updated_age', 'sn_has_assignee'],
    secret: ['sn_category', 'sn_caller', 'sn_assignee', 'sn_group'],
    sealed: ['sn_short_description', 'sn_description', 'sn_custom.*'],
    probe: { public: 'sn_state', publicValue: 'new', secret: 'sn_caller', sealed: 'sn_short_description' },
  },
];

const namesWith = (schema: Schema, label: Label): string[] => schema.fields.filter((f) => f.label === label).map((f) => f.name).sort();

describe.each(DESKS)('$schema.id labels', (d) => {
  it('has its own versioned id and the `lines` source (the grammar names no other record source, P-1)', () => {
    expect(d.schema.id).toMatch(/^[a-z]+-[a-z]+\/1$/);
    expect(d.schema.source).toBe('lines');
  });

  it('keeps exactly these Public fields: a field added later is a new schema id', () => {
    expect(namesWith(d.schema, 'public')).toEqual([...d.public].sort());
  });

  it('keeps exactly these Secret fields: the people and the account-defined values', () => {
    expect(namesWith(d.schema, 'secret')).toEqual([...d.secret].sort());
  });

  it('keeps exactly these Sealed fields: the free text and every custom field', () => {
    expect(namesWith(d.schema, 'sealed')).toEqual([...d.sealed].sort());
  });

  it('makes every Public field a bounded kind: a dictionary entry or a 0/1 presence flag, never free text', () => {
    for (const f of d.schema.fields.filter((x) => x.label === 'public')) {
      expect(['dict', 'int'], f.name).toContain(f.type.kind);
      if (f.type.kind === 'int') expect(f.type, f.name).toEqual({ kind: 'int', min: 0, max: 1 });
    }
  });

  it('has no timestamp field: a Public time would read out every ticket, and ages are buckets', () => {
    for (const f of d.schema.fields) expect(f.type.kind, f.name).not.toBe('ms');
    expect(lookupField(d.schema, 'start_ms')).toBeUndefined();
  });

  it('shares the age vocabulary with the tracker schemas', () => {
    expect(d.schema.dictionaries.ages).toEqual(JIRA_ISSUES_SCHEMA.dictionaries.ages);
  });

  it('makes every custom field Sealed by default, whatever its name', () => {
    const family = d.sealed.find((n) => n.endsWith('.*'))?.slice(0, -2) ?? '';
    for (const key of ['f1', 'u_anything', 'cf_x']) expect(lookupField(d.schema, `${family}.${key}`)?.label, key).toBe('sealed');
  });

  it('refuses names it does not know (fail closed): the vendor\'s own names and unprefixed ones', () => {
    for (const f of ['status', 'priority', 'subject', 'requester_id', 'email', 'password', d.prefix, `${d.prefix}secret_thing`]) {
      expect(lookupField(d.schema, f), f).toBeUndefined();
    }
  });

  it('prefixes every field name, so no desk shares a name with another schema', () => {
    for (const f of d.schema.fields) expect(f.name.startsWith(d.prefix), f.name).toBe(true);
  });
});

describe('the desk schemas as a set', () => {
  const lineSchemas: Schema[] = [LINES_SCHEMA, JIRA_ISSUES_SCHEMA, CONFLUENCE_PAGES_SCHEMA, ...DESKS.map((d) => d.schema)];

  it('shares no field name between any two `lines` schemas, so a probe belongs to exactly one of them (deriveAuto)', () => {
    for (const [i, a] of lineSchemas.entries()) {
      for (const b of lineSchemas.slice(i + 1)) {
        const inB = new Set(b.fields.map((f) => f.name));
        expect(a.fields.map((f) => f.name).filter((n) => inB.has(n)), `${a.id} / ${b.id}`).toEqual([]);
      }
    }
    expect(HAR_SCHEMA.source).toBe('requests');
  });

  it('is registered under its own id, and is offered as a file format (not a tracker)', () => {
    expect([...DESK_SCHEMA_IDS].sort()).toEqual(['freshdesk-tickets/1', 'servicenow-incidents/1', 'zendesk-tickets/1']);
    for (const d of DESKS) {
      expect(SCHEMAS[d.schema.id]).toBe(d.schema);
      expect(TRACKER_SCHEMA_IDS).not.toContain(d.schema.id);
    }
  });

  it('caps how many tickets one export may hold, inside the documented safe range', () => {
    expect(DESK_MAX_RECORDS).toBeGreaterThanOrEqual(TRACKER_MAX_RECORDS);
    expect(DESK_MAX_RECORDS).toBeLessThanOrEqual(200_000);
  });
});

describe.each(DESKS)('the unchanged gate over $schema.id (decisions from the text and the schema only)', (d) => {
  const { public: pub, publicValue, secret, sealed } = d.probe;

  it('answers a Public question free', () => {
    expect(ask(d.schema, `from lines where ${pub} == "${publicValue}" return count() in buckets [0, 1, 10, 50]`)).toEqual({
      kind: 'release',
      costBits: 0,
    });
  });

  it('answers a Public presence question free', () => {
    const flag = d.public.find((n) => n.includes('_has_'));
    expect(flag).toBeDefined();
    expect(ask(d.schema, `from lines where ${flag ?? ''} == 0 return exists() as bool`)).toEqual({ kind: 'release', costBits: 0 });
  });

  it('charges a Secret question one bit, and a bucketed count by its buckets', () => {
    expect(ask(d.schema, `from lines where ${secret} == "x" return exists() as bool`)).toEqual({ kind: 'release', costBits: 1 });
    expect(ask(d.schema, `from lines where ${secret} == "x" return count() in buckets [0, 1, 5, 20]`)).toEqual({
      kind: 'release',
      costBits: 2,
    });
  });

  it('charges the implicit flow: a Public count over a filter that hides a Secret condition is Secret too', () => {
    expect(ask(d.schema, `from lines where ${pub} == "${publicValue}" and not (${secret} == "x") return count() in buckets [0, 1, 5]`)).toEqual({
      kind: 'release',
      costBits: 2,
    });
  });

  it('refuses a pick over a Secret-filtered set (no declassifier)', () => {
    expect(ask(d.schema, `from lines where ${secret} == "x" return first.${pub} as dict(${dictOf(d.schema, pub)})`)).toMatchObject({
      kind: 'refuse',
      rule: 'no-declassifier',
    });
  });

  it('refuses any question that depends on a Sealed field', () => {
    for (const f of [...d.sealed.filter((n) => !n.endsWith('.*')), `${d.sealed.find((n) => n.endsWith('.*'))?.slice(0, -2) ?? ''}.f1`]) {
      expect(ask(d.schema, `from lines where ${f} == "x" return exists() as bool`), f).toMatchObject({
        kind: 'refuse',
        rule: 'sealed-dependency',
      });
    }
    expect(sealed).toBeDefined();
  });

  it('refuses a probe written for another desk: its field names are not this schema\'s', () => {
    const other = DESKS.find((x) => x.schema.id !== d.schema.id);
    expect(ask(d.schema, `from lines where ${other?.probe.public ?? ''} == "x" return exists() as bool`)).toMatchObject({
      kind: 'refuse',
      rule: 'unknown-field',
    });
  });
});

function dictOf(schema: Schema, name: string): string {
  const spec = lookupField(schema, name);
  return spec?.type.kind === 'dict' ? spec.type.dict : '';
}
