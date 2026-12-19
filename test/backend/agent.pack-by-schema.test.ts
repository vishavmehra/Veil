// P2-3 desk-exports: the agent loads the pack that matches the schema of the ticket's file (Zendesk, Freshdesk, ServiceNow),
// and the request-log pack when no kind is given. A model, when one is asked, still receives the typed history and the
// pack summary of that pack and nothing from a file (I-6); what it drafts must type against that schema.
import { PACK_SCHEMA_IDS } from '@veil/core';
import { describe, expect, it } from 'vitest';
import demoJson from '../../packs/demo.pack.json';
import freshdeskJson from '../../packs/freshdesk.pack.json';
import servicenowJson from '../../packs/servicenow.pack.json';
import zendeskJson from '../../packs/zendesk.pack.json';
import { askProbeAction, nextProbeAction } from '../../src/agent/actions';
import { DEFAULT_PACK_SCHEMA, hasPack, loadPack, packOf, schemaIdOf, schemaIdOfText } from '../../src/agent/pack';
import { call, makeSite, pair, SCOPE } from './harness';

const USER = { accountId: 'acc-1' };

const BY_SCHEMA: Record<string, { json: { id: string; schema: string; symptom: string; probes: { id: string; text: string }[] } }> = {
  'har/1': { json: demoJson },
  'zendesk-tickets/1': { json: zendeskJson },
  'freshdesk-tickets/1': { json: freshdeskJson },
  'servicenow-incidents/1': { json: servicenowJson },
};
const DESKS = ['zendesk-tickets/1', 'freshdesk-tickets/1', 'servicenow-incidents/1'];

describe('which pack a schema gets', () => {
  it('loads the request-log pack with no argument, as before desks existed', () => {
    expect(loadPack().id).toBe('pk.demoapp.auth/1');
    expect(loadPack(DEFAULT_PACK_SCHEMA)).toBe(loadPack());
    expect(schemaIdOf(loadPack())).toBe('har/1');
  });

  it.each(Object.keys(BY_SCHEMA))('loads the pack written for %s, and that pack names that schema', (schemaId) => {
    const pack = loadPack(schemaId);
    expect(pack.id).toBe(BY_SCHEMA[schemaId]?.json.id);
    expect(pack.schema).toBe(`sch.${schemaId}`);
    expect(schemaIdOf(pack)).toBe(schemaId);
    expect(hasPack(schemaId)).toBe(true);
    expect(loadPack(schemaId)).toBe(pack); // validated once
  });

  it('the schemas that have a pack are exactly PACK_SCHEMA_IDS', () => {
    expect([...PACK_SCHEMA_IDS].sort()).toEqual(Object.keys(BY_SCHEMA).sort());
    for (const id of PACK_SCHEMA_IDS) expect(hasPack(id)).toBe(true);
  });

  it.each(['lines/1', 'jira-issues/1', 'confluence-pages/1', 'nothing/9', '', '__proto__', 'constructor', 'hasOwnProperty', 'toString'])(
    'has no pack for %j and says so in a fixed message, never guessing one',
    (id) => {
      expect(hasPack(id)).toBe(false);
      expect(() => loadPack(id)).toThrow('agent: there is no question list for this kind of file');
    },
  );

  it('reads an absent schema as the default and refuses anything that is not a text', () => {
    expect(packOf(undefined)).toBe(loadPack());
    expect(packOf('zendesk-tickets/1')).toBe(loadPack('zendesk-tickets/1'));
    for (const bad of [null, 7, {}, [], true, ['zendesk-tickets/1']]) expect(() => packOf(bad)).toThrow('there is no question list');
  });

  it('finds the schema of one of a pack\'s own questions from its text, and the default for any other text', () => {
    for (const [schemaId, { json }] of Object.entries(BY_SCHEMA)) {
      for (const p of json.probes) expect(schemaIdOfText(p.text), p.id).toBe(schemaId);
    }
    expect(schemaIdOfText('from requests where status == 1 return exists() as bool')).toBe('har/1');
    expect(schemaIdOfText('')).toBe('har/1');
  });

  it('no two packs share a question text', () => {
    const all = Object.values(BY_SCHEMA).flatMap(({ json }) => json.probes.map((p) => p.text));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('agent.next picks the pack of the schema it is given', () => {
  it.each(Object.keys(BY_SCHEMA))('%s: the first question is that pack\'s, and it is the same on every call', async (schemaId) => {
    const site = makeSite('vendor');
    const first = await call(site, 'agent.next', { scope: SCOPE, schemaId });
    const again = await call(site, 'agent.next', { scope: SCOPE, schemaId });
    expect(first).toEqual(again);
    expect('probeText' in first).toBe(true);
    if ('probeText' in first) {
      expect(first.provider).toBe('none');
      expect(BY_SCHEMA[schemaId]?.json.probes.map((p) => p.text)).toContain(first.probeText);
    }
  });

  it('with no schema, asks the request-log pack\'s question: the call every earlier client makes', async () => {
    const site = makeSite('vendor');
    const next = await call(site, 'agent.next', { scope: SCOPE });
    expect('probeText' in next && BY_SCHEMA['har/1']?.json.probes.map((p) => p.text).includes(next.probeText)).toBe(true);
  });

  it.each(['lines/1', 'nothing/9', 'constructor'])('refuses a schema with no pack (%s) with a fixed message', async (schemaId) => {
    const site = makeSite('vendor');
    await expect(call(site, 'agent.next', { scope: SCOPE, schemaId })).rejects.toThrow('there is no question list for this kind of file');
  });

  it('refuses a schema id that is not a text', async () => {
    const site = makeSite('vendor');
    for (const schemaId of [7, null, {}, ['zendesk-tickets/1']]) {
      await expect(call(site, 'agent.next', { scope: SCOPE, schemaId } as never)).rejects.toThrow();
    }
  });

  it('counts a question of one pack as used only in that pack\'s run', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA } = await pair(owner, vendor);
    const zd = await call(vendor, 'agent.next', { scope: SCOPE, schemaId: 'zendesk-tickets/1' });
    if (!('probeText' in zd)) throw new Error('expected a question');
    await call(vendor, 'probe.send', { partner: orgA, text: zd.probeText, schemaId: 'zendesk-tickets/1', scope: SCOPE });
    const after = await call(vendor, 'agent.next', { scope: SCOPE, schemaId: 'zendesk-tickets/1' });
    expect('probeText' in after && after.probeText !== zd.probeText).toBe(true);
    const demo = await call(vendor, 'agent.next', { scope: SCOPE });
    expect(demo).toEqual(await call(makeSite('fresh'), 'agent.next', { scope: SCOPE })); // the demo pack's run is untouched
  });
});

describe('the Rovo actions', () => {
  it('next-probe takes an optional schema and refuses one that is not a text', async () => {
    const site = makeSite('vendor');
    const desk = await nextProbeAction(site.deps, { scope: SCOPE, schema: 'freshdesk-tickets/1' });
    expect(BY_SCHEMA['freshdesk-tickets/1']?.json.probes.map((p) => p.text)).toContain(desk.probeText);
    const plain = await nextProbeAction(site.deps, { scope: SCOPE });
    expect(BY_SCHEMA['har/1']?.json.probes.map((p) => p.text)).toContain(plain.probeText);
    await expect(nextProbeAction(site.deps, { scope: SCOPE, schema: 4 })).rejects.toThrow('schema must be a schema id');
  });

  it('ask-probe sends a pack question as the schema of its pack, and a draft as the schema it is told', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA } = await pair(owner, vendor);
    // Live check 3: the action needs a signed-in user who may see the ticket (rovo-ask.guard.test.ts).
    vendor.platform.jira.issues.set('ACME-12', { key: 'ACME-12', summary: 'ACME-12', resolved: false, remainingSeconds: null, blockedBy: [], blocks: [] });
    const zd = BY_SCHEMA['zendesk-tickets/1']?.json.probes[0]?.text ?? '';
    await askProbeAction(vendor.deps, { partner: orgA, scope: SCOPE, text: zd }, USER);
    const draft = 'from lines where zd_status == "open" return count() in buckets [0, 1, 5]';
    await askProbeAction(vendor.deps, { partner: orgA, scope: SCOPE, text: draft, schema: 'zendesk-tickets/1' }, USER);
    const inbox = await call(owner, 'probe.inbox', { scope: SCOPE });
    expect(inbox.map((i) => i.probe.schemaId)).toEqual(['zendesk-tickets/1', 'zendesk-tickets/1']);
    await expect(askProbeAction(vendor.deps, { partner: orgA, scope: SCOPE, text: draft, schema: 4 }, USER)).rejects.toThrow('schema must be a schema id');
  });
});

// ---- a model, when one is asked ---------------------------------------------------------------------------------------

const MODEL_KEY = 'test-key-not-a-secret';
const SECRET = 'SYNTHETIC-PRIVATE';

async function untilModel(schemaId: string, draft: string) {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA } = await pair(owner, vendor);
  vendor.env.ANTHROPIC_API_KEY = MODEL_KEY;
  vendor.env.VEIL_CLAUDE_MODEL = 'test-model';
  const toModel: string[] = [];
  const passOn = vendor.platform.http.responder;
  vendor.platform.http.responder = (req) => {
    if (!req.url.startsWith('https://api.anthropic.com/')) return passOn(req);
    toModel.push(req.body ?? '');
    return { status: 200, text: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ probes: [{ text: draft }] }) }] }) };
  };
  let last: Awaited<ReturnType<typeof call<'agent.next'>>> | undefined;
  for (let step = 0; step < 30; step++) {
    last = await call(vendor, 'agent.next', { scope: SCOPE, schemaId });
    if (last.provider !== 'none') break;
    if ('probeText' in last) await call(vendor, 'probe.send', { partner: orgA, text: last.probeText, schemaId, scope: SCOPE });
  }
  return { last, toModel };
}

describe.each(DESKS)('a model for %s', (schemaId) => {
  const pack = BY_SCHEMA[schemaId]?.json;
  const field = schemaId.startsWith('zendesk') ? 'zd_status' : schemaId.startsWith('freshdesk') ? 'fd_status' : 'sn_state';
  const value = schemaId.startsWith('servicenow') ? 'new' : 'open';

  it('is given this pack and no other, and no file content', async () => {
    const { last, toModel } = await untilModel(schemaId, `from lines where ${field} == "${value}" return count() in buckets [0, 1, 5]`);
    expect(last?.provider).toBe('claude');
    expect(toModel.length).toBeGreaterThan(0);
    const body = toModel.join('\n');
    const inBody = (text: string): boolean => body.includes(JSON.stringify(text).slice(1, -1)); // the request is JSON: quotes are escaped
    for (const p of pack?.probes ?? []) expect(inBody(p.text), p.id).toBe(true);
    for (const [other, { json }] of Object.entries(BY_SCHEMA)) {
      if (other !== schemaId) for (const p of json.probes) expect(inBody(p.text), `${other} ${p.id}`).toBe(false);
    }
    expect(body).not.toContain(SECRET);
  });

  it('may ask a draft that types against this schema', async () => {
    const { last } = await untilModel(schemaId, `from lines where ${field} == "${value}" return count() in buckets [0, 1, 5]`);
    expect(last && 'probeText' in last).toBe(true);
  });

  it('may not ask a draft written for another schema: it falls back to the planner\'s conclusion', async () => {
    const { last } = await untilModel(schemaId, 'from requests where status == 500 return count() in buckets [0, 1, 5]');
    expect(last?.provider).toBe('claude');
    expect(last && 'diagnosis' in last).toBe(true);
  });
});
