// P2 other support desks: the three small probe packs (`packs/zendesk.pack.json`, `freshdesk.pack.json`,
// `servicenow.pack.json`). A pack is data (CLAUDE.md §4.2). This checks the rules `validatePack` cannot (content.md §2.3):
// every probe text types against the pack's own schema at exactly the cost and label the pack states, and the answers
// each cause expects are what the real evaluator gives over rows that cause would produce. The agent loads these packs by
// the schema of the ticket's file (`loadPack(schemaId)`): that is `test/backend/agent.pack-by-schema.test.ts`, and the planner
// running each pack to a diagnosis is `desk-agent.planner.test.ts`.
import { describe, expect, it } from 'vitest';
import freshdeskJson from '../../packs/freshdesk.pack.json';
import servicenowJson from '../../packs/servicenow.pack.json';
import zendeskJson from '../../packs/zendesk.pack.json';
import { DEFAULT_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import { consistent, validatePack } from '../../packages/core/src/agent/packs';
import type { Pack } from '../../packages/core/src/agent/packs';
import { assess } from '../../packages/core/src/agent/least-disclosure';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { SCHEMAS } from '../../packages/core/src/schemas';
import type { RecordRow, Schema } from '../../packages/core/src/types/labels';

interface Desk {
  name: string;
  json: unknown;
  schemaId: string;
  /** Field and value names the scenarios use, per desk. */
  f: { status: string; open: string; wait: string; assigned: string; age: string; priority: string; urgent: string; group: string };
}

const DESKS: Desk[] = [
  {
    name: 'zendesk',
    json: zendeskJson,
    schemaId: 'zendesk-tickets/1',
    f: { status: 'zd_status', open: 'open', wait: 'pending', assigned: 'zd_has_assignee', age: 'zd_created_age', priority: 'zd_priority', urgent: 'urgent', group: 'zd_organization' },
  },
  {
    name: 'freshdesk',
    json: freshdeskJson,
    schemaId: 'freshdesk-tickets/1',
    f: { status: 'fd_status', open: 'open', wait: 'pending', assigned: 'fd_has_responder', age: 'fd_created_age', priority: 'fd_priority', urgent: 'urgent', group: 'fd_company' },
  },
  {
    name: 'servicenow',
    json: servicenowJson,
    schemaId: 'servicenow-incidents/1',
    f: { status: 'sn_state', open: 'new', wait: 'on_hold', assigned: 'sn_has_assignee', age: 'sn_created_age', priority: 'sn_priority', urgent: 'critical', group: 'sn_group' },
  },
];

function load(json: unknown): Pack {
  const result = validatePack(json);
  if (!result.ok) throw new Error(`pack invalid: ${JSON.stringify(result.errors)}`);
  return result.pack;
}

function schemaOf(id: string): Schema {
  const s = SCHEMAS[id];
  if (s === undefined) throw new Error(`no schema ${id}`);
  return s;
}

/** A row with every listed field present and empty, so a scenario sets only what it means. */
function blank(schema: Schema): RecordRow {
  const row: RecordRow = {};
  for (const f of schema.fields) if (!f.name.endsWith('.*')) row[f.name] = f.type.kind === 'int' ? 0 : null;
  return row;
}

describe.each(DESKS)('$name pack', (desk) => {
  const pack = load(desk.json);
  const schema = schemaOf(desk.schemaId);

  it('validates, names its schema, and is a small pack of three causes', () => {
    expect(pack.schema).toBe(`sch.${desk.schemaId}`);
    expect(pack.id).toBe(`pk.${desk.name}.handling/1`);
    expect(pack.causes).toHaveLength(3);
    expect(pack.probes.length).toBeGreaterThanOrEqual(5);
    expect(pack.probes.length).toBeLessThanOrEqual(8);
  });

  it('every probe types against the pack\'s schema at the cost and label the pack states', () => {
    for (const p of pack.probes) {
      const a = assess(p.text, schema);
      expect(a, p.id).toBeDefined();
      expect({ id: p.id, costBits: a?.costBits, label: a?.label }, p.id).toEqual({ id: p.id, costBits: p.costBits, label: p.label });
    }
  });

  it('only Public probes are free, one Secret probe costs one bit, and the total is under the default ticket budget', () => {
    const secret = pack.probes.filter((p) => p.label === 'secret');
    expect(secret.map((p) => p.costBits)).toEqual([1]);
    expect(pack.probes.filter((p) => p.label === 'public').every((p) => p.costBits === 0)).toBe(true);
    expect(secret.reduce((n, p) => n + p.costBits, 0)).toBeLessThan(DEFAULT_TICKET_BUDGET_BITS);
  });

  it('asks nothing that touches a Sealed field (free text is never a condition or an output)', () => {
    for (const p of pack.probes) {
      for (const f of schema.fields) {
        if (f.label === 'sealed') expect(p.text, `${p.id} names ${f.name}`).not.toContain(f.name.replace('.*', ''));
      }
    }
  });

  it('explains every cause in plain words and claims no certainty', () => {
    for (const c of pack.causes) {
      expect(c.explain, c.id).toBeTruthy();
      expect(c.fix, c.id).toBeTruthy();
      expect(`${c.title} ${c.explain ?? ''} ${c.fix ?? ''}`, c.id).not.toMatch(/\b(proves?|guarantee[sd]?|certain|tamper|zero leakage)\b/i);
      expect(c.explain ?? '', c.id).toMatch(/\bmay\b/i);
    }
  });

  describe('the answers each cause expects are what the evaluator gives over rows that cause would produce', () => {
    const { f } = desk;
    const many = (n: number, over: RecordRow): RecordRow[] => Array.from({ length: n }, () => ({ ...blank(schema), ...over }));
    const run = (text: string, rows: RecordRow[]): unknown => {
      const typed = typeProbe({ id: 'p', text, schemaId: schema.id, sender: 's', sig: '' }, parseProbe(text), schema);
      return evaluate(typed, rows, schema);
    };
    const scenarios: Record<string, RecordRow[]> = {
      // Twelve open tickets and nobody on any of them; all recent.
      'cz.unowned': many(12, { [f.status]: f.open, [f.assigned]: 0, [f.age]: 'week', [f.group]: 'g1' }),
      // Thirty open tickets, all owned, the oldest more than a year old, one waiting ticket.
      'cz.backlog': [
        ...many(29, { [f.status]: f.open, [f.assigned]: 1, [f.age]: 'older', [f.group]: 'g1' }),
        ...many(1, { [f.status]: f.open, [f.assigned]: 1, [f.age]: 'older', [f.group]: 'g2' }),
        ...many(1, { [f.status]: f.wait, [f.assigned]: 1, [f.age]: 'month', [f.group]: 'g1' }),
      ],
      // Three open, twenty waiting; everything recent and owned.
      'cz.waiting': [
        ...many(3, { [f.status]: f.open, [f.assigned]: 1, [f.age]: 'week', [f.group]: 'g1' }),
        ...many(20, { [f.status]: f.wait, [f.assigned]: 1, [f.age]: 'week', [f.group]: 'g1' }),
      ],
    };

    it.each(Object.keys(scenarios))('%s', (causeId) => {
      const cause = pack.causes.find((c) => c.id === causeId);
      expect(cause, causeId).toBeDefined();
      const rows = scenarios[causeId] ?? [];
      for (const p of pack.probes) {
        const answer = run(p.text, rows) as Parameters<typeof consistent>[2];
        if (cause === undefined) continue;
        expect(consistent(cause, p.id, answer), `${causeId} / ${p.id} gave ${JSON.stringify(answer)}`).toBe(true);
      }
    });

    it('the scenarios of different causes are told apart by at least one probe', () => {
      const answersOf = (id: string): string => JSON.stringify(pack.probes.map((p) => run(p.text, scenarios[id] ?? [])));
      const ids = Object.keys(scenarios);
      expect(new Set(ids.map(answersOf)).size).toBe(ids.length);
    });
  });
});

describe('the three packs together', () => {
  it('use distinct ids and distinct schemas, and none shares an id with the demo pack', () => {
    const packs = DESKS.map((d) => load(d.json));
    expect(new Set(packs.map((p) => p.id)).size).toBe(3);
    expect(new Set(packs.map((p) => p.schema)).size).toBe(3);
    expect(packs.every((p) => p.id !== 'pk.demoapp.auth/1')).toBe(true);
  });
});
