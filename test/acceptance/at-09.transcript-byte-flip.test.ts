// AT-09 on a transcript exported from a real two-site run: both sites export, the file verifies; then EVERY character of
// the exported text is changed in turn and the file is re-verified with the same function the Veil page uses
// (`verifyTranscriptText`). Anything inside the entries must fail. What the sweep finds that the criterion does not
// say: the header of the file (`v`, `partner`, `scope`) is not covered by the hash chain, so a change there still
// "verifies". That is recorded in the matrix as a finding, and the test below allows exactly those fields to survive,
// so any NEW unprotected place would fail it.
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_SECRET_QUESTION, HOSTILE_EMAIL } from '../../static/shared/demo';
import { transcriptJson, verifyTranscriptText } from '../../static/shared/transcript';
import { ask, call, makeSite, pair, SCOPE, PUBLIC_PROBE } from '../backend/harness';
import { openDevice, runAgent } from './support';

/** A character of the same kind, so the file stays valid JSON where it can: digits stay digits, letters stay letters. */
function otherThan(c: string): string {
  if (c >= '0' && c <= '8') return String.fromCharCode(c.charCodeAt(0) + 1);
  if (c === '9') return '0';
  if (c >= 'a' && c < 'z') return String.fromCharCode(c.charCodeAt(0) + 1);
  if (c === 'z') return 'a';
  if (c >= 'A' && c < 'Z') return String.fromCharCode(c.charCodeAt(0) + 1);
  if (c === 'Z') return 'A';
  return '#';
}

async function exported() {
  const owner = makeSite('owner');
  const vendor = makeSite('vendor');
  const { orgA, orgB } = await pair(owner, vendor);
  const device = await openDevice(owner);
  await runAgent(vendor, orgA, device); // answered probes, free
  await ask(vendor, orgA, DEMO_SECRET_QUESTION); // answered, one bit
  await ask(vendor, orgA, HOSTILE_EMAIL); // refused
  await ask(vendor, orgA, PUBLIC_PROBE);
  await device.drain(SCOPE);
  const ownerFile = transcriptJson(orgB, SCOPE, await call(owner, 'inspector.export', { partner: orgB, scope: SCOPE }));
  const vendorFile = transcriptJson(orgA, SCOPE, await call(vendor, 'inspector.export', { partner: orgA, scope: SCOPE }));
  return { ownerFile, vendorFile, orgA, orgB };
}

describe('AT-09: the exported transcript verifies, and one changed byte makes it fail', () => {
  let run: Awaited<ReturnType<typeof exported>>; // one real run, read by every test below
  beforeAll(async () => {
    run = await exported();
  }, 120_000);

  it('the data owner exports a transcript that verifies, with answers and a refusal in it; the asker keeps no chain', async () => {
    const { ownerFile, vendorFile } = run;
    const v = verifyTranscriptText(ownerFile);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.entries).toBeGreaterThan(8);
    expect(ownerFile).toContain('sealed-dependency');
    // As built, the asking site has no transcript chain of its own to export: its record is the list of answers it received.
    expect(verifyTranscriptText(vendorFile)).toEqual({ ok: true, entries: 0 });
  });

  it('changing any single character inside the entries makes verification fail (every position, owner file)', async () => {
    const { ownerFile } = run;
    const entriesAt = ownerFile.indexOf('"entries"');
    expect(entriesAt).toBeGreaterThan(0);
    const survivors: number[] = [];
    let tried = 0;
    for (let i = entriesAt; i < ownerFile.length; i++) {
      const c = ownerFile.charAt(i);
      if (/\s/.test(c)) continue; // indentation is not content
      const changed = ownerFile.slice(0, i) + otherThan(c) + ownerFile.slice(i + 1);
      if (changed === ownerFile) continue;
      tried++;
      if (verifyTranscriptText(changed).ok) survivors.push(i);
    }
    expect(tried).toBeGreaterThan(2000);
    expect(survivors.map((i) => `${i}: ...${ownerFile.slice(Math.max(0, i - 24), i + 8)}...`)).toEqual([]);
  });

  it('in the header, only `v`, `partner` and `scope` can change without failing (the finding), nothing else does', async () => {
    const { ownerFile } = run;
    const entriesAt = ownerFile.indexOf('"entries"');
    const survivors: number[] = [];
    for (let i = 0; i < entriesAt; i++) {
      const c = ownerFile.charAt(i);
      if (/\s/.test(c)) continue;
      const changed = ownerFile.slice(0, i) + otherThan(c) + ownerFile.slice(i + 1);
      if (changed !== ownerFile && verifyTranscriptText(changed).ok) survivors.push(i);
    }
    // Which header text survived a change: the VALUES of v, partner and scope (a changed key name is not found, or still parses).
    const header = JSON.parse(ownerFile) as { v: number; partner: string; scope: string };
    const allowed = [`"v": ${header.v}`, `"partner": "${header.partner}"`, `"scope": "${header.scope}"`];
    const spans = allowed.map((a) => ownerFile.indexOf(a)).map((start, k) => [start, start + (allowed[k]?.length ?? 0)] as const);
    for (const i of survivors) expect(spans.some(([from, to]) => i >= from && i < to), `position ${i}`).toBe(true);
    expect(survivors.length).toBeGreaterThan(0); // the finding is real today; if the header is ever covered, this line is the one to retire
  });

  it('a file with an entry reordered, removed from the middle, duplicated or with its answer swapped fails', async () => {
    const { ownerFile } = run;
    const doc = JSON.parse(ownerFile) as { entries: { n: number; answer?: unknown }[] };
    const withEntries = (entries: unknown[]): string => JSON.stringify({ ...doc, entries });
    const e = doc.entries;
    expect(verifyTranscriptText(withEntries(e)).ok).toBe(true);
    expect(verifyTranscriptText(withEntries([e[1], e[0], ...e.slice(2)])).ok).toBe(false);
    expect(verifyTranscriptText(withEntries([...e.slice(0, 3), ...e.slice(4)])).ok).toBe(false);
    expect(verifyTranscriptText(withEntries([...e.slice(0, 3), e[2], ...e.slice(3)])).ok).toBe(false);
    const answered = e.findIndex((x) => x.answer !== undefined);
    expect(answered).toBeGreaterThanOrEqual(0);
    const flipped = e.map((x, i) => (i === answered ? { ...x, answer: typeof x.answer === 'boolean' ? !x.answer : 12345 } : x));
    expect(verifyTranscriptText(withEntries(flipped)).ok).toBe(false);
    expect(verifyTranscriptText('{"entries": 7}')).toEqual({ ok: false, invalid: true });
  });
});
