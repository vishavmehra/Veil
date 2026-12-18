// The guided demo's loopback (D-51): one site is its own partner, and a probe goes round through the same envelope,
// gate, ledger and Inspector code a two-site run uses. The first block shows the loopback site's records equal what
// two real sites hold between them; the second shows the path is the real one (a forged envelope is still refused, and
// nothing goes out over HTTP); the third shows ordinary self-pairing is still refused.
import { describe, expect, it } from 'vitest';
import { COST_BOUND_BITS, COST_SAME_BITS, encodeEnvelope, probeSigningText, ulid, type Envelope } from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import type { Deps } from '../../src/deps';
import { HANDLERS } from '../../src/resolvers';
import { siteIdentity } from '../../src/state/identity';
import { K } from '../../src/state/keys';
import { loadAccount } from '../../src/state/ledger';
import { getPartner } from '../../src/state/partners';
import { loadProbe } from '../../src/state/records';
import { enqueueAndFlush } from '../../src/transport/outbox';
import { LOOPBACK_URL, withLoopback } from '../../src/transport/loopback';
import { handleInboundGuarded } from '../../src/webtrigger/guard';
import { boundChangedComment } from '../../src/text';
import graphFix from '../../demo/graph.fix.json';
import graphSlip from '../../demo/graph.slip.json';
import type { Invoke } from '../../static/shared/bridge';
import { DEMO_MILESTONE_KEY, HOSTILE_TOKEN } from '../../static/shared/demo';
import { boundHistory, boundNow } from '../../static/shared/demo-supplier';
import type { ProveFn } from '../../static/shared/prover';
import { receivedBounds } from '../../static/shared/received-bounds';
import { sendVerifiedDate } from '../../static/shared/schedule-flow';
import type { FlowResult } from '../../static/shared/schedule-flow';
import { sentBoundsOf } from '../../static/shared/site-reads';
import {
  ask,
  call,
  connect,
  makeSite,
  pair,
  PUBLIC_PROBE,
  SCOPE,
  SEALED_PROBE,
  SECRET_PROBE,
  type Site,
} from './harness';
import demoSource from '../../static/shared/demo.ts?raw';

const HASH = 'b'.repeat(64);

/** A resolver call on the loopback site's wired deps (the ones `prodDeps` builds). */
async function lb<N extends keyof typeof HANDLERS>(
  deps: Deps,
  name: N,
  req: Parameters<(typeof HANDLERS)[N]>[1],
): Promise<Awaited<ReturnType<(typeof HANDLERS)[N]>>> {
  return (await (HANDLERS[name] as (d: Deps, r: unknown, c: unknown) => unknown)(deps, req, {})) as Awaited<
    ReturnType<(typeof HANDLERS)[N]>
  >;
}

/** A site with a loopback partner, joined and confirmed the way the demo does it. */
async function loopbackSite(): Promise<{ site: Site; deps: Deps; self: string }> {
  const site = makeSite('solo');
  const deps = withLoopback(site.deps, handleInboundGuarded);
  const self = (await siteIdentity(site.deps)).org;
  const joined = await lb(deps, 'partner.join', { code: '', inboundUrl: LOOPBACK_URL });
  expect(joined.state).toBe('pending');
  expect((await lb(deps, 'partner.confirm', { partner: self })).state).toBe('active');
  return { site, deps, self };
}

type Round = {
  /** ids in the order they were sent, by what they are */
  labels: Map<string, string>;
  crossings: string[];
  ticketLedger: string[];
  relationshipLedger: string[];
  answers: string[];
  inbox: string[];
};

const norm = (labels: Map<string, string>, id: string): string => labels.get(id) ?? '?';

/** What one conversation leaves behind, with random ids replaced by what each probe was. */
async function summarise(
  labels: Map<string, string>,
  crossings: { kind: string; ref: string; costBits: number; rule?: string | undefined }[],
  owner: { deps: Deps; partnerOfAsker: string },
  asker: { deps: Deps },
  scope = SCOPE,
): Promise<Round> {
  const ledger = async (s: string): Promise<string[]> =>
    (await loadAccount(owner.deps, owner.partnerOfAsker, s)).entries.map(
      (e) => `${e.n}:${e.kind}:${norm(labels, e.ref)}:${e.costBits}:${e.spentAfter}`,
    );
  const answers = await lb(asker.deps, 'answers.list', { scope });
  const inbox = await lb(owner.deps, 'probe.inbox', { scope });
  return {
    labels,
    crossings: crossings
      .map((c) => `${c.kind}:${norm(labels, c.ref)}:${c.costBits}:${c.rule ?? ''}`)
      .sort(),
    ticketLedger: await ledger(scope),
    relationshipLedger: await ledger('relationship'),
    answers: answers.map((a) => `${norm(labels, a.probeId)}:${JSON.stringify(a.value)}:${a.costBits}`).sort(),
    inbox: inbox.map((i) => `${norm(labels, i.probe.id)}:${i.decision.kind}`),
  };
}

describe('loopback round trip equals a two-site run', () => {
  it('leaves the same ledger entries and the same crossings as two real sites hold between them', async () => {
    // --- two real sites: a owns the file, b asks ---
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    const twoLabels = new Map<string, string>();
    for (const [label, text] of [['public', PUBLIC_PROBE], ['secret', SECRET_PROBE], ['sealed', SEALED_PROBE]] as const) {
      twoLabels.set(await ask(b, orgA, text), label);
    }
    const idOf = (labels: Map<string, string>, label: string): string =>
      [...labels].find(([, l]) => l === label)?.[0] ?? '';
    await call(a, 'gate.recordAnswer', { probeId: idOf(twoLabels, 'public'), value: 1, tick: 0, fileHash: HASH });
    await call(a, 'gate.recordAnswer', { probeId: idOf(twoLabels, 'secret'), value: true, tick: 1, fileHash: HASH });
    const twoCrossings = [
      ...(await call(a, 'inspector.timeline', { partner: orgB, cursor: null })).items,
      ...(await call(b, 'inspector.timeline', { partner: orgA, cursor: null })).items,
    ];
    const two = await summarise(twoLabels, twoCrossings, { deps: a.deps, partnerOfAsker: orgB }, { deps: b.deps });

    // --- one site, loopback: the same conversation ---
    const { site, deps, self } = await loopbackSite();
    const oneLabels = new Map<string, string>();
    for (const [label, text] of [['public', PUBLIC_PROBE], ['secret', SECRET_PROBE], ['sealed', SEALED_PROBE]] as const) {
      const { probeId } = await lb(deps, 'probe.send', { partner: self, text, schemaId: 'har/1', scope: SCOPE });
      oneLabels.set(probeId, label);
    }
    await lb(deps, 'gate.recordAnswer', { probeId: idOf(oneLabels, 'public'), value: 1, tick: 0, fileHash: HASH });
    await lb(deps, 'gate.recordAnswer', { probeId: idOf(oneLabels, 'secret'), value: true, tick: 1, fileHash: HASH });
    const oneCrossings = (await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items;
    const one = await summarise(oneLabels, oneCrossings, { deps, partnerOfAsker: self }, { deps });

    expect(one.ticketLedger).toEqual(two.ticketLedger);
    expect(one.relationshipLedger).toEqual(two.relationshipLedger);
    expect(one.answers).toEqual(two.answers);
    expect(one.inbox).toEqual(two.inbox);
    // The loopback site's one timeline is both companies' timelines on one page (the judge plays both). Pairing is the
    // one difference: two sites each confirm and each records the head it sent and the head it received (SEC-09); a
    // loopback site confirms once, so it holds one sent and one received head row.
    const noHeads = (rows: readonly string[]): string[] => rows.filter((r) => !r.startsWith('head:'));
    expect(noHeads(one.crossings)).toEqual(noHeads(two.crossings));
    expect(one.crossings.filter((r) => r.startsWith('head:'))).toHaveLength(2);
    expect(two.crossings.filter((r) => r.startsWith('head:'))).toHaveLength(4);

    // Spot checks on what the equality means: the Secret probe cost its one bit, the Sealed one was refused for free.
    expect(one.ticketLedger).toEqual([
      '0:probe:public:0:0',
      '1:probe:secret:' + COST_SAME_BITS + ':' + COST_SAME_BITS,
      '2:refusal:sealed:0:' + COST_SAME_BITS,
    ]);
    expect(one.crossings.filter((c) => c.startsWith('refusal:sealed'))).toEqual([
      'refusal:sealed:0:',
      'refusal:sealed:0:sealed-dependency',
    ]); // the notice the asker recorded, and the owner's refusal with its rule (sorted)

    // Both sequence counters agree and nothing is waiting: every envelope was delivered and accepted in order.
    const partner = await getPartner(site.deps, self);
    expect(partner?.lastSeqIn).toBe(partner?.lastSeqOut);
    const waiting = (await site.store.list<{ delivered: boolean; failed?: boolean }>(K.outboxPrefix(self))).filter(
      (r) => !r.value.delivered && r.value.failed !== true,
    );
    expect(waiting).toEqual([]);
  });

  it('charges before it answers, as the gate always does (P-14): the ledger key is written before the probe is released', async () => {
    const { site, deps, self } = await loopbackSite();
    const mark = site.store.writes.length;
    const { probeId } = await lb(deps, 'probe.send', { partner: self, text: SECRET_PROBE, schemaId: 'har/1', scope: SCOPE });
    const keys = site.store.keysSince(mark);
    const firstLedger = keys.findIndex((k) => k.startsWith(`ledger:${self}:${SCOPE}:`));
    const stored = keys.indexOf(K.probe(probeId));
    expect(firstLedger).toBeGreaterThanOrEqual(0);
    expect(stored).toBeGreaterThan(firstLedger);
    expect((await loadProbe(site.deps, probeId))?.status).toBe('charged');
  });

  it('a withheld probe stays charged and the asker is told, over loopback too', async () => {
    const { site, deps, self } = await loopbackSite();
    const { probeId } = await lb(deps, 'probe.send', { partner: self, text: SECRET_PROBE, schemaId: 'har/1', scope: SCOPE });
    expect(await lb(deps, 'gate.recordAnswer', { probeId, withhold: true })).toEqual({ ok: true });
    expect((await loadAccount(site.deps, self, SCOPE)).spentBits).toBe(COST_SAME_BITS);
    expect(await lb(deps, 'answers.list', { scope: SCOPE })).toEqual([]);
  });
});

describe('loopback uses the real path', () => {
  it('sends nothing over HTTP: the platform sees no request at all', async () => {
    const { site, deps, self } = await loopbackSite();
    await lb(deps, 'probe.send', { partner: self, text: PUBLIC_PROBE, schemaId: 'har/1', scope: SCOPE });
    expect(site.platform.http.sent).toEqual([]);
  });

  it('refuses a forged envelope exactly as the web trigger would (P-11): the signature is checked on loopback too', async () => {
    const { site, deps, self } = await loopbackSite();
    await lb(deps, 'probe.send', { partner: self, text: PUBLIC_PROBE, schemaId: 'har/1', scope: SCOPE });
    const rows = await site.store.list<{ env: Envelope }>(K.outboxPrefix(self));
    const real = rows[0]?.value.env;
    if (real === undefined) throw new Error('no envelope was queued');
    const forged = encodeEnvelope({ ...real, seq: real.seq + 10 });
    const res = await deps.platform.http.post(LOOPBACK_URL, forged);
    expect(res.status).toBe(401); // bad-signature: the envelope was altered after it was signed
    const again = await deps.platform.http.post(LOOPBACK_URL, '{"not":"an envelope"}');
    expect(again.status).toBe(400);
  });

  it('a real partner address still goes to the platform, not to this site', async () => {
    const site = makeSite('solo');
    const deps = withLoopback(site.deps, handleInboundGuarded);
    site.platform.http.responder = () => ({ status: 204, text: '' });
    const res = await deps.platform.http.post('https://other.webtrigger.atlassian.app/public/x', '{}');
    expect(res.status).toBe(204);
    expect(site.platform.http.sent.map((r) => r.url)).toEqual(['https://other.webtrigger.atlassian.app/public/x']);
  });

  it('the loopback join is idempotent, and only an administrator can make it', async () => {
    const { site, deps, self } = await loopbackSite();
    const again = await lb(deps, 'partner.join', { code: '', inboundUrl: LOOPBACK_URL });
    expect(again).toMatchObject({ id: self, state: 'active', inboundUrl: LOOPBACK_URL });
    const other = makeSite('other');
    other.platform.jira.admin = false;
    await expect(call(other, 'partner.join', { code: '', inboundUrl: LOOPBACK_URL })).rejects.toThrow(/administrator/);
    expect(site.platform.jira.admin).toBe(true);
  });

  it('the marker in the browser bundle equals the one the backend delivers to', () => {
    expect(demoSource).toContain(`'${LOOPBACK_URL}'`);
  });
});

describe('scenes 2 and 3 over loopback: a verified date, then a changed one', () => {
  const CIRCUIT_ID = 'c'.repeat(64);
  const TICKET = 'DEMO-1';

  function seedPlan(site: Site, extra: boolean): void {
    const issue = (key: string, days: number, blockedBy: string[]): void => {
      site.platform.jira.issues.set(key, {
        key,
        summary: key,
        resolved: false,
        remainingSeconds: days * 8 * 3600,
        blockedBy,
        blocks: [],
      });
    };
    issue('NWF-3', 2, extra ? ['NWF-2', 'NWF-4'] : ['NWF-2']); // the milestone
    issue('NWF-2', 3, []);
    if (extra) issue('NWF-4', 3, []);
  }

  /** The supplier side of the demo, minus the browser's proving: what `sendVerifiedDate` asks the backend to do. */
  async function sendDate(deps: Deps, site: Site, self: string, days: number): Promise<void> {
    const snap = await lb(deps, 'schedule.snapshot', { milestone: 'NWF-3' });
    const { inclusion } = await lb(deps, 'schedule.commit', { snapshotId: snap.snapshotId });
    const stored = await site.store.get<{ commitment: string }>(K.snap(snap.snapshotId));
    const commitment = stored?.commitment ?? '';
    await lb(deps, 'schedule.submit', {
      partner: self,
      proof: {
        id: 'browser-id',
        circuitId: CIRCUIT_ID,
        head: { org: '0'.repeat(32), size: 0, root: '0', at: 'x', sig: '' },
        snapshotLeaf: { seq: inclusion.seq, size: 1, path: [] },
        commitment,
        boundDays: days,
        proof: { pi_a: ['1', '2', '1'] },
        publicSignals: [commitment, snap.milestoneRef, String(snap.milestoneIdx), String(days)],
      },
    });
  }

  it('the customer side receives and verifies the date, and a changed plan gives a newer one, each charged once', async () => {
    const { site, deps, self } = await loopbackSite();
    site.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    seedPlan(site, false);
    await lb(deps, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: 'NWF-3' });
    await sendDate(deps, site, self, 7);
    let rows = (await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items;
    expect(receivedBounds(rows).map((b) => `${b.issueKey}:${b.days}`)).toEqual([`${TICKET}:7`]);
    expect((await loadAccount(site.deps, self, `ticket:${TICKET}`)).spentBits).toBe(COST_BOUND_BITS);
    expect(site.platform.jira.comments.map((c) => c.key)).toEqual([TICKET]);

    // Scene 3, the older way: a task is added and the customer asks again. The open request (D-62) makes that unnecessary; see the next block.
    seedPlan(site, true);
    await lb(deps, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: 'NWF-3' });
    await sendDate(deps, site, self, 14);
    rows = (await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items;
    expect(receivedBounds(rows).map((b) => `${b.issueKey}:${b.days}`)).toEqual([`${TICKET}:14`]);
    expect(boundHistory(rows, TICKET)).toEqual([7, 14]);
    expect((await loadAccount(site.deps, self, `ticket:${TICKET}`)).spentBits).toBe(2 * COST_BOUND_BITS);
    expect(site.platform.jira.comments).toHaveLength(2);
  });

  it('a date nobody asked for is not sent, on loopback as between two sites', async () => {
    const { site, deps, self } = await loopbackSite();
    site.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    seedPlan(site, false);
    await expect(sendDate(deps, site, self, 7)).rejects.toThrow(/did not ask/);
    expect((await loadAccount(site.deps, self, `ticket:${TICKET}`)).spentBits).toBe(0);
  });
});

// Scene 3 as the judge plays it (demo-script §5): the supplier card's own flow (`sendVerifiedDate`, the one function the
// Schedule tab and "Demo: run the daily check now" both call), over loopback, on the demo's real plan files. The customer
// asks once. Nothing asks again after the plan changes: the open request takes the newer date (D-62). Only the browser's
// proving is replaced (a stub that returns the circuit's public signals) and the Groth16 check is the fake verdict.
describe('scene 3 on one site: the demo button re-checks and the date moves', () => {
  const CIRCUIT_ID = 'd'.repeat(64);
  const TICKET = 'DEMO-1';
  const HOUR = 3_600_000;
  const MILESTONE = DEMO_MILESTONE_KEY;
  const keyOfTask = (id: string): string => `${graphFix.project.key}-${graphFix.tasks.findIndex((x) => x.id === id) + 1}`;
  const SLIP_KEY = `${graphFix.project.key}-${graphFix.tasks.length + 1}`; // the tenth issue the seed script creates

  /** demo/graph.fix.json as the supplier's Jira holds it: nine open issues, estimates in seconds, "is blocked by" links. */
  function seedFix(site: Site): void {
    for (const task of graphFix.tasks) {
      const blockedBy = graphFix.links.filter((l) => l.blocked === task.id).map((l) => keyOfTask(l.blocker));
      const blocks = graphFix.links.filter((l) => l.blocker === task.id).map((l) => keyOfTask(l.blocked));
      site.platform.jira.issues.set(keyOfTask(task.id), {
        key: keyOfTask(task.id),
        summary: task.summary,
        resolved: false,
        remainingSeconds: task.hours * 3600,
        blockedBy,
        blocks,
      });
    }
  }

  /** What the judge does in Jira in scene 3: one new issue, 3 days, linked as blocking the slip file's target. */
  function addSlip(site: Site, hours: number = graphSlip.task.hours): void {
    const target = keyOfTask(graphSlip.blocks[0] ?? '');
    site.platform.jira.issues.set(SLIP_KEY, {
      key: SLIP_KEY,
      summary: graphSlip.task.summary,
      resolved: false,
      remainingSeconds: hours * 3600,
      blockedBy: [],
      blocks: [target],
    });
    const blocked = site.platform.jira.issues.get(target);
    if (blocked !== undefined) site.platform.jira.issues.set(target, { ...blocked, blockedBy: [...blocked.blockedBy, SLIP_KEY] });
  }

  /** The supplier card's "Demo: run the daily check now": reads what was last sent, then runs the shared flow. */
  async function runCheck(deps: Deps, self: string): Promise<{ result: FlowResult; steps: string[]; calls: string[] }> {
    const steps: string[] = [];
    const calls: string[] = [];
    const invoke: Invoke = async (name, request) => {
      calls.push(name);
      return (await (HANDLERS[name] as (d: Deps, r: unknown, c: unknown) => Promise<unknown>)(deps, request, {})) as never;
    };
    const prove: ProveFn = (input) =>
      Promise.resolve({
        proof: { stub: true },
        publicSignals: [input.commitment, input.milestoneRef, input.milestoneIdx, input.boundDays].map(String),
        circuitId: CIRCUIT_ID,
        verifiedHere: true,
        ms: 1,
      });
    const sent = sentBoundsOf(await lb(deps, 'partner.list', {}), self).find((b) => b.milestone === MILESTONE);
    const result = await sendVerifiedDate(
      invoke,
      prove,
      self,
      MILESTONE,
      (s) => steps.push(s),
      sent === undefined ? undefined : { snapshotId: sent.snapshotId, days: sent.days },
    );
    return { result, steps, calls };
  }

  const spent = async (site: Site, self: string): Promise<number> =>
    (await loadAccount(site.deps, self, `ticket:${TICKET}`)).spentBits;
  const received = async (deps: Deps, self: string): Promise<number[]> =>
    boundHistory((await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items, TICKET);

  it('sends 10, finds nothing changed and sends nothing, then the added issue gives 14 with "was within 10", asked once', async () => {
    const { site, deps, self } = await loopbackSite();
    site.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    seedFix(site);

    // Scene 2: the customer asks once; the supplier's first send.
    await lb(deps, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: MILESTONE });
    site.clock.now += HOUR;
    expect((await runCheck(deps, self)).result).toEqual({ kind: 'sent', boundDays: 10 });
    expect(await received(deps, self)).toEqual([10]);
    expect(await spent(site, self)).toBe(COST_BOUND_BITS);
    expect(site.platform.jira.comments.map((c) => c.key)).toEqual([TICKET]);

    // The button before anything changed: "Checked: the plan still fits". No proof, nothing sent, nothing charged.
    site.clock.now += HOUR;
    const crossingsBefore = (await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items.length;
    const same = await runCheck(deps, self);
    expect(same.result).toEqual({ kind: 'unchanged', boundDays: 10 });
    expect(same.calls).toEqual(['schedule.snapshot', 'schedule.refresh']);
    expect((await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items).toHaveLength(crossingsBefore);
    expect(await spent(site, self)).toBe(COST_BOUND_BITS);
    expect(site.platform.jira.comments).toHaveLength(1);

    // Scene 3: the judge adds "Database migration", 3 days, blocking the fix issue. The card shows the old date until the check.
    addSlip(site);
    expect(await received(deps, self)).toEqual([10]);
    site.clock.now += HOUR;
    const slipped = await runCheck(deps, self);
    expect(slipped.result).toEqual({ kind: 'sent', boundDays: 14 });
    expect(slipped.calls).toEqual(['schedule.snapshot', 'schedule.commit', 'schedule.submit']); // no schedule.request: asked once
    expect(await received(deps, self)).toEqual([10, 14]);
    expect(boundNow(await received(deps, self))).toEqual({ now: 14, was: 10 });
    expect(await spent(site, self)).toBe(2 * COST_BOUND_BITS);

    // The customer's linked issue says what moved, from the claim string, with the day of the plan.
    const notes = site.platform.jira.comments.filter((c) => c.key === TICKET).map((c) => c.text);
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain('within 14 working days');
    expect(notes[1]).toContain('(was within 10)');
    expect(notes[1]).toBe(boundChangedComment(14, 10, new Date(site.clock.now).toISOString().slice(0, 10)));

    // Pressing it again: the plan still fits 14, so nothing more is proved, sent or charged.
    site.clock.now += HOUR;
    expect((await runCheck(deps, self)).result).toEqual({ kind: 'unchanged', boundDays: 14 });
    expect(await spent(site, self)).toBe(2 * COST_BOUND_BITS);
    expect(site.platform.jira.comments).toHaveLength(2);
  });

  it('an estimate that does not move the longest path leaves the date alone: nothing sent, nothing charged', async () => {
    // The trap in the old instruction ("an issue that blocks the milestone"): 3 days next to a 9 day path changes nothing.
    const { site, deps, self } = await loopbackSite();
    site.vkey.value = { vkey: {}, circuitIds: [CIRCUIT_ID] };
    seedFix(site);
    await lb(deps, 'schedule.request', { partner: self, issueKey: TICKET, milestoneRef: MILESTONE });
    expect((await runCheck(deps, self)).result).toEqual({ kind: 'sent', boundDays: 10 });
    site.platform.jira.issues.set(SLIP_KEY, {
      key: SLIP_KEY,
      summary: 'beside the plan',
      resolved: false,
      remainingSeconds: 3 * 8 * 3600,
      blockedBy: [],
      blocks: [MILESTONE],
    });
    const milestone = site.platform.jira.issues.get(MILESTONE);
    if (milestone !== undefined) site.platform.jira.issues.set(MILESTONE, { ...milestone, blockedBy: [...milestone.blockedBy, SLIP_KEY] });
    site.clock.now += HOUR;
    expect((await runCheck(deps, self)).result).toEqual({ kind: 'unchanged', boundDays: 10 });
    expect(await spent(site, self)).toBe(COST_BOUND_BITS);
  });

  it('the plan files name the issues the screen tells the judge about: the milestone and the one the new issue must block', () => {
    expect(MILESTONE).toBe(keyOfTask('release'));
    expect(keyOfTask(graphSlip.blocks[0] ?? '')).toBe(keyOfTask('fix'));
    expect(SLIP_KEY).not.toBe(MILESTONE);
  });
});

describe('the hostile "read the token" question (demo step 1.8)', () => {
  it('is rejected on the asking side before anything leaves: no crossing, no ledger entry, nothing queued', async () => {
    const { site, deps, self } = await loopbackSite();
    const before = (await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items.length;
    const queued = (await site.store.list(K.outboxPrefix(self))).length; // the confirm message from the pairing
    await expect(
      lb(deps, 'probe.send', { partner: self, text: HOSTILE_TOKEN, schemaId: 'har/1', scope: SCOPE }),
    ).rejects.toThrow(/^probe:/);
    expect((await lb(deps, 'inspector.timeline', { partner: self, cursor: null })).items).toHaveLength(before);
    expect((await loadAccount(site.deps, self, SCOPE)).entries).toEqual([]);
    expect(await site.store.list(K.outboxPrefix(self))).toHaveLength(queued);
  });

  it('software that skips that check is refused by the data owner and the refusal is listed, charging nothing', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA, orgB } = await pair(a, b);
    // b's own code is replaced by an asker that never runs the early check: it signs the probe and queues it as it is.
    const me = await siteIdentity(b.deps);
    const id = ulid(b.deps.now(), b.deps.rand(10));
    const probe = {
      id,
      text: HOSTILE_TOKEN,
      schemaId: 'har/1',
      sender: me.org,
      sig: hex(sign(utf8(probeSigningText({ id, text: HOSTILE_TOKEN, schemaId: 'har/1' })), me.sign.secretKey)),
    };
    await enqueueAndFlush(b.deps, orgA, { type: 'probe', scope: SCOPE, probe });
    const items = (await call(a, 'inspector.timeline', { partner: orgB, cursor: null })).items;
    expect(items.filter((c) => c.ref === id).map((c) => `${c.kind}:${c.rule ?? ''}:${c.costBits}`)).toEqual([
      'refusal:no-output-shape:0',
    ]);
    expect((await call(a, 'probe.inbox', { scope: SCOPE })).map((i) => i.decision.kind)).toEqual(['refuse']);
    expect((await loadAccount(a.deps, orgB, SCOPE)).spentBits).toBe(0);
  });
});

describe('ordinary self-pairing is still refused (partner.join)', () => {
  it("a site's own real address is not accepted as a partner", async () => {
    const a = makeSite('a');
    connect(a); // its own address now reaches its own inbound handler, so the join gets as far as the identity check
    await expect(call(a, 'partner.join', { code: 'ABCDEFGHJKMN', inboundUrl: a.url })).rejects.toThrow(
      /cannot pair with itself/,
    );
    expect(await getPartner(a.deps, (await siteIdentity(a.deps)).org)).toBeUndefined();
  });
});
