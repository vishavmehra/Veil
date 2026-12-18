// The Inspector, the transcript and the portal explain a probe from its text alone (`deriveAuto`). The tracker schemas share
// the `lines` record source with `lines/1`, so the text of a probe about issues must still be explained with the issue
// schema, and a probe about log lines must not change at all.
import { describe, expect, it } from 'vitest';
import { derive, deriveAuto } from '../../static/shared/derive';

const ISSUES = 'from lines where status == "in_progress" return count() in buckets [0, 1, 2, 3, 10]';
const ASSIGNEE = 'from lines where assignee == "x" return exists() as bool';
const SEALED = 'from lines where summary == "x" return exists() as bool';
const LOG = 'from lines where level == "error" return count() in buckets [0, 1, 5, 20]';
const PAGES = 'from lines where content_type == "page" return count() in buckets [0, 5, 50]';

describe('deriveAuto with the tracker schemas', () => {
  it('explains a probe about issues with the issue schema: Public is free, Secret costs a bit', () => {
    expect(deriveAuto(ISSUES)).toMatchObject({ ok: true, schema: { id: 'jira-issues/1' }, decision: { kind: 'release', costBits: 0 } });
    expect(deriveAuto(ASSIGNEE)).toMatchObject({ ok: true, schema: { id: 'jira-issues/1' }, decision: { kind: 'release', costBits: 1 } });
  });

  it('explains a refusal about issues with the rule the gate used, not "unknown field"', () => {
    expect(deriveAuto(SEALED)).toMatchObject({
      ok: true,
      schema: { id: 'jira-issues/1' },
      decision: { kind: 'refuse', rule: 'sealed-dependency' },
    });
  });

  it('explains a probe about pages with the page schema', () => {
    expect(deriveAuto(PAGES)).toMatchObject({ ok: true, schema: { id: 'confluence-pages/1' } });
  });

  it('leaves log-line probes on lines/1, and request probes on har/1', () => {
    expect(deriveAuto(LOG)).toMatchObject({ ok: true, schema: { id: 'lines/1' } });
    expect(deriveAuto('from requests return count() in buckets [0, 1, 5]')).toMatchObject({ ok: true, schema: { id: 'har/1' } });
  });

  it('reports the lines/1 error when no line schema knows the field', () => {
    expect(deriveAuto('from lines where nope == 1 return exists() as bool')).toMatchObject({ ok: false, rule: 'unknown-field' });
  });

  it('agrees with deriving against the named schema', () => {
    const named = derive(ASSIGNEE, 'jira-issues/1');
    const auto = deriveAuto(ASSIGNEE);
    expect(auto.ok && named.ok && auto.decision).toEqual(named.ok && named.decision);
  });

  it('applies the owner\'s label overrides to the schema that fits', () => {
    expect(deriveAuto(ISSUES, { status: 'secret' })).toMatchObject({ ok: true, decision: { kind: 'release', costBits: 3 } }); // five edges: 3 bits
  });
});
