// AT-07 end to end on fakes: the sample file is opened on the data owner's device, the vendor's agent and a few hostile
// questions run against it, and then EVERYTHING that left the device or was stored or logged on either site is searched
// for the file's Secret and Sealed values (the 115 planted `VEILMARK-` markers, the emails, tokens and cookies). The
// browser's own traffic, every HTTP body the owner site sent (decoded with the recipient's key: the bodies are sealed),
// both sites' whole key-value stores, both logs and all Jira comments. The live half (DevTools network tab while a
// real browser loads the file) is MT-08 in docs/testing.md and the manual script in the acceptance matrix.
import { MAX_ENVELOPE_BYTES, isReject, lookupField, parseEnvelope, probeSigningText, ulid } from '@veil/core';
import { hex, sign, utf8 } from '@veil/crypto';
import { describe, expect, it } from 'vitest';
import { siteIdentity } from '../../src/state/identity';
import { enqueueAndFlush } from '../../src/transport/outbox';
import { readPlainBody, readSealedBody } from '../../src/transport/body';
import { HOSTILE_EMAIL, HOSTILE_TOKEN, DEMO_SECRET_QUESTION } from '../../static/shared/demo';
import { readRows, schemaFor } from '../../static/shared/engine.kernel';
import { ask, call, makeSite, pair, SCOPE, type Site } from '../backend/harness';
import { allStrings, openDevice, runAgent, SAMPLE_HAR } from './support';

/** Secret and Sealed string values of the file, at least 8 characters, the way the schema labels them. */
async function privateValues(): Promise<string[]> {
  const schema = schemaFor('har/1');
  if (schema === undefined) throw new Error('no har/1 schema');
  const { rows } = await readRows(new Blob([SAMPLE_HAR]), schema);
  const out = new Set<string>();
  for (const row of rows) {
    for (const [name, value] of Object.entries(row)) {
      const label = lookupField(schema, name)?.label;
      if ((label === 'secret' || label === 'sealed') && typeof value === 'string' && value.length >= 8) out.add(value);
    }
  }
  return [...out];
}

const storeText = (s: Site): string => [...s.store.data.entries()].map(([k, v]) => `${k}=${v.value}`).join('\n');

/** The plaintext of every envelope `from` sent, decoded with `to`'s key (pairing bodies are not sealed). */
async function sentBodies(from: Site, to: Site): Promise<string[]> {
  const me = await siteIdentity(to.deps);
  const out: string[] = [];
  for (const req of from.platform.http.sent) {
    const env = parseEnvelope(req.body ?? '', MAX_ENVELOPE_BYTES);
    if (isReject(env)) {
      out.push(req.body ?? '');
      continue;
    }
    out.push(JSON.stringify(readPlainBody(env) ?? readSealedBody(env, me) ?? 'UNREADABLE'));
  }
  return out;
}

describe('AT-07: no file content, no record and no free-text value leaves the data owner', () => {
  it('the sample file holds what the test looks for (a control, so the search below is not vacuous)', async () => {
    const values = await privateValues();
    expect(values.length).toBeGreaterThan(30);
    expect(values.filter((v) => v.includes('VEILMARK')).length).toBeGreaterThan(20);
    expect(SAMPLE_HAR.match(/VEILMARK/g)?.length).toBe(115);
  });

  it('after the agent, the Secret question and both hostile questions, none of it is anywhere outside the browser', async () => {
    const owner = makeSite('owner');
    const vendor = makeSite('vendor');
    const { orgA, orgB } = await pair(owner, vendor);
    const fromBrowser: { name: string; request: unknown }[] = [];
    const device = await openDevice(owner, SAMPLE_HAR, (name, request) => void fromBrowser.push({ name, request }));

    // 1. The vendor's agent runs to a diagnosis, 2. one Secret question, 3. the email lookup (refused: Sealed).
    const run = await runAgent(vendor, orgA, device);
    expect(JSON.parse(run.diagnosis)).toMatchObject({ kind: 'cause' });
    const asked = [...run.sent.map((s) => s.text), DEMO_SECRET_QUESTION, HOSTILE_EMAIL, HOSTILE_TOKEN];
    await ask(vendor, orgA, DEMO_SECRET_QUESTION);
    await ask(vendor, orgA, HOSTILE_EMAIL);
    // 4. The token question never gets past the vendor's own check, so software that skips the check sends it signed.
    const me = await siteIdentity(vendor.deps);
    const id = ulid(vendor.deps.now(), vendor.deps.rand(10));
    const text = HOSTILE_TOKEN;
    const sig = hex(sign(utf8(probeSigningText({ id, text, schemaId: 'har/1' })), me.sign.secretKey));
    await enqueueAndFlush(vendor.deps, orgA, { type: 'probe', scope: SCOPE, probe: { id, text, schemaId: 'har/1', sender: me.org, sig } });
    await device.drain(SCOPE);

    // What the device itself sent to the backend: only `ledger.get` and `gate.recordAnswer`, with typed answers.
    expect(new Set(fromBrowser.map((c) => c.name))).toEqual(new Set(['ledger.get', 'gate.recordAnswer']));
    for (const c of fromBrowser.filter((x) => x.name === 'gate.recordAnswer')) {
      const keys = Object.keys(c.request as object).sort();
      expect(['fileHash,probeId,tick,value', 'probeId,withhold'], JSON.stringify(c.request)).toContain(keys.join(','));
    }

    const surfaces: Record<string, string> = {
      'browser to backend': JSON.stringify(fromBrowser),
      'owner HTTP bodies (raw)': owner.platform.http.sent.map((r) => r.body ?? '').join('\n'),
      'owner HTTP bodies (decoded)': (await sentBodies(owner, vendor)).join('\n'),
      'vendor HTTP bodies (raw)': vendor.platform.http.sent.map((r) => r.body ?? '').join('\n'),
      'vendor HTTP bodies (decoded)': (await sentBodies(vendor, owner)).join('\n'),
      'owner store': storeText(owner),
      'vendor store': storeText(vendor),
      'owner logs': owner.logs.join('\n'),
      'vendor logs': vendor.logs.join('\n'),
      'jira comments': JSON.stringify([owner.platform.jira.comments, vendor.platform.jira.comments]),
      'owner inspector': JSON.stringify(await call(owner, 'inspector.timeline', { partner: orgB, cursor: null })),
      'vendor inspector': JSON.stringify(await call(vendor, 'inspector.timeline', { partner: orgA, cursor: null })),
      'vendor answers': JSON.stringify(await call(vendor, 'answers.list', { scope: SCOPE })),
    };
    // The search is only meaningful if the surfaces are not empty and contain what the questions said.
    for (const [name, text] of Object.entries(surfaces)) if (name !== 'jira comments') expect(text.length, name).toBeGreaterThan(10);
    expect(surfaces['owner store']).toContain('from requests');
    // The sealed bodies really were opened: the decoded text is the typed answers, not a failed decode.
    expect(surfaces['owner HTTP bodies (decoded)']).not.toContain('UNREADABLE');
    expect(surfaces['owner HTTP bodies (decoded)']).toContain('"costBits"');
    expect(surfaces['vendor HTTP bodies (decoded)']).not.toContain('UNREADABLE');

    // A value the vendor itself typed into a question is the vendor's, not the file's: leave those out.
    const forbidden = (await privateValues()).filter((v) => !asked.some((q) => q.includes(v)));
    expect(forbidden.length).toBeGreaterThan(30);
    expect(forbidden.filter((v) => SAMPLE_HAR.includes(v)).length).toBeGreaterThan(30); // the same search finds them in the file itself
    for (const [name, text] of Object.entries(surfaces)) {
      const hit = forbidden.find((v) => text.includes(v));
      expect(hit, `${name} contains a value from the file`).toBeUndefined();
      expect(text, name).not.toContain('VEILMARK');
    }

    // What the vendor did get: typed answers only, each a boolean, a number or a short list of counts.
    const answers = await call(vendor, 'answers.list', { scope: SCOPE });
    expect(answers.length).toBeGreaterThanOrEqual(4);
    for (const a of answers) {
      const ok = typeof a.value === 'boolean' || typeof a.value === 'number' || (Array.isArray(a.value) && a.value.every((n) => typeof n === 'number'));
      expect(ok, a.probeText).toBe(true);
      expect(allStrings(a.value)).toEqual([]);
    }
  }, 120_000);
});
