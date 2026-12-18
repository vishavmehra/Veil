// P2 other support desks: the Inspector, the transcript and the portal explain a probe from its text alone (`deriveAuto`).
// The desk schemas share the `lines` record source, so a probe about tickets is explained with the schema its field names
// belong to, and nothing that was explained before changes.
import { describe, expect, it } from 'vitest';
import { derive, deriveAuto } from '../../static/shared/derive';

const ZD = 'from lines where zd_status == "open" return count() in buckets [0, 1, 10, 50]';
const FD = 'from lines where fd_status == "pending" return count() in buckets [0, 1, 10, 50]';
const SN = 'from lines where sn_state == "on_hold" return count() in buckets [0, 1, 10, 50]';
const ZD_SECRET = 'from lines where zd_organization == "x" return exists() as bool';
const FD_SEALED = 'from lines where fd_subject == "x" return exists() as bool';
const LOG = 'from lines where level == "error" return count() in buckets [0, 1, 5, 20]';
const ISSUES = 'from lines where status == "in_progress" return count() in buckets [0, 1, 2, 3, 10]';

describe('deriveAuto with the support-desk schemas', () => {
  it.each([
    [ZD, 'zendesk-tickets/1'],
    [FD, 'freshdesk-tickets/1'],
    [SN, 'servicenow-incidents/1'],
  ])('explains a probe about tickets with its own desk schema, Public and free: %s', (text, id) => {
    expect(deriveAuto(text)).toMatchObject({ ok: true, schema: { id }, decision: { kind: 'release', costBits: 0 } });
  });

  it('charges a Secret field a bit and refuses a Sealed one with the rule the gate used', () => {
    expect(deriveAuto(ZD_SECRET)).toMatchObject({ ok: true, schema: { id: 'zendesk-tickets/1' }, decision: { kind: 'release', costBits: 1 } });
    expect(deriveAuto(FD_SEALED)).toMatchObject({ ok: true, schema: { id: 'freshdesk-tickets/1' }, decision: { kind: 'refuse', rule: 'sealed-dependency' } });
  });

  it('leaves log-line, issue and request probes where they were', () => {
    expect(deriveAuto(LOG)).toMatchObject({ ok: true, schema: { id: 'lines/1' } });
    expect(deriveAuto(ISSUES)).toMatchObject({ ok: true, schema: { id: 'jira-issues/1' } });
    expect(deriveAuto('from requests return count() in buckets [0, 1, 5]')).toMatchObject({ ok: true, schema: { id: 'har/1' } });
  });

  it('reports the lines/1 error when no line schema knows the field', () => {
    expect(deriveAuto('from lines where zd_nope == 1 return exists() as bool')).toMatchObject({ ok: false, rule: 'unknown-field' });
  });

  it('a desk probe named against another desk\'s schema is refused as an unknown field', () => {
    expect(derive(ZD, 'freshdesk-tickets/1')).toMatchObject({ ok: false, rule: 'unknown-field' });
  });

  it('agrees with deriving against the named schema', () => {
    const named = derive(ZD_SECRET, 'zendesk-tickets/1');
    const auto = deriveAuto(ZD_SECRET);
    expect(auto.ok && named.ok && auto.decision).toEqual(named.ok && named.decision);
  });

  it('applies the owner\'s label overrides to the schema that fits: a Public status made Secret costs bits', () => {
    expect(deriveAuto(ZD, { zd_status: 'secret' })).toMatchObject({ ok: true, decision: { kind: 'release', costBits: 2 } }); // four edges: 2 bits
  });
});
