// P2-3 desk-exports: the deterministic planner (no model) runs each support-desk pack to a diagnosis. The answers come from
// the real evaluator over synthetic situations, one per cause of the pack, both as rows and as an export file read by the
// real parser. The planner's own properties on the demo pack are `agent.planner.test.ts`; this is the same loop on the
// packs the agent now loads for a Zendesk, Freshdesk or ServiceNow file.
import { describe, expect, it } from 'vitest';
import { diagnose } from '../../packages/core/src/agent/diagnosis';
import type { GatedHistory, Pack } from '../../packages/core/src/agent/packs';
import { initialCandidates, narrow, nextProbe } from '../../packages/core/src/agent/planner';
import { AGENT_MAX_PROBES, DEFAULT_TICKET_BUDGET_BITS } from '../../packages/core/src/config';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import type { RecordRow } from '../../packages/core/src/types/labels';
import { parseFreshdeskTickets, parseServicenowIncidents, parseZendeskTickets } from '../../packages/parsers/src';
import { DESK_SCENARIOS, loadPackJson, scenarioRows, schemaById, type DeskScenarios } from '../helpers/desk-scenarios';

const parsers = {
  zendesk: parseZendeskTickets,
  freshdesk: parseFreshdeskTickets,
  servicenow: parseServicenowIncidents,
} as const;

interface Run {
  asked: string[];
  bits: number;
  history: GatedHistory[number][];
  candidates: string[];
  stop: string;
}

/** The agent's loop over `rows`: ask what the planner picks, answer it with the evaluator, narrow, until it stops. */
function run(pack: Pack, schemaId: string, rows: readonly RecordRow[]): Run {
  const schema = schemaById(schemaId);
  const cost = (id: string): number => pack.probes.find((p) => p.id === id)?.costBits ?? Infinity;
  const out: Run = { asked: [], bits: 0, history: [], candidates: initialCandidates(pack), stop: '' };
  for (;;) {
    const step = nextProbe(pack, out.candidates, out.asked, DEFAULT_TICKET_BUDGET_BITS - out.bits, cost);
    if (step.kind === 'stop') {
      out.stop = step.reason;
      return out;
    }
    const probe = pack.probes.find((p) => p.id === step.probeId);
    if (probe === undefined) throw new Error(`planner chose a probe the pack does not have: ${step.probeId}`);
    const typed = typeProbe({ id: probe.id, text: probe.text, schemaId, sender: 's', sig: '' }, parseProbe(probe.text), schema);
    const answer = evaluate(typed, rows as RecordRow[], schema);
    out.asked.push(probe.id);
    out.bits += cost(probe.id);
    out.history.push({ probeId: probe.id, probeText: probe.text, answer });
    out.candidates = narrow(pack, out.candidates, probe.id, answer);
    if (out.asked.length > AGENT_MAX_PROBES) throw new Error('the planner did not stop');
  }
}

describe.each(DESK_SCENARIOS)('$name pack: provider none', (desk: DeskScenarios) => {
  const pack = loadPackJson(desk.json);
  const causes = pack.causes.map((c) => c.id);

  it.each(causes)('names %s from the evaluator\'s answers over rows, citing probes it asked', (cause) => {
    const r = run(pack, desk.schemaId, scenarioRows(desk, cause));
    expect(r.candidates, `asked ${r.asked.join(', ')}`).toEqual([cause]);
    expect(r.asked.length).toBeGreaterThan(0);
    expect(r.asked.length).toBeLessThanOrEqual(AGENT_MAX_PROBES);
    expect(r.bits).toBeLessThan(DEFAULT_TICKET_BUDGET_BITS);
    const d = diagnose(pack, initialCandidates(pack), r.history);
    expect(d).toMatchObject({ kind: 'cause', cause });
    if (d.kind === 'cause') {
      expect(d.citations.length).toBeGreaterThan(0);
      for (const id of d.citations) expect(r.asked).toContain(id);
    }
  });

  it.each(causes)('names %s from an export file the real parser read', (cause) => {
    const rows = parsers[desk.name](desk.file(cause), schemaById(desk.schemaId));
    expect(rows.length).toBeGreaterThan(0);
    const r = run(pack, desk.schemaId, rows);
    expect(r.candidates, `asked ${r.asked.join(', ')}`).toEqual([cause]);
    expect(diagnose(pack, initialCandidates(pack), r.history)).toMatchObject({ kind: 'cause', cause });
  });

  it('asks the same questions in the same order on every run', () => {
    const rows = scenarioRows(desk, causes[0] ?? '');
    expect(run(pack, desk.schemaId, rows).asked).toEqual(run(pack, desk.schemaId, rows).asked);
  });
});
