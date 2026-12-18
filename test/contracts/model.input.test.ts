// Contract P-13 / I-6: no model ever receives file content. The guard is the input type: a provider is given gated
// history (probe texts from the pack and typed answers), the pack, and the ticket text the counterparty already holds.
// Compile-time checks run under `npm run typecheck`; the runtime checks run under vitest. Protected.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { initialCandidates, narrow, type AnswerValue, type GatedAnswer, type GatedHistory } from '@veil/core';
import { loadPack } from '../../src/agent/pack';
import type { ModelProvider, PackSummary, SuggestInput, Suggestion } from '../../src/agent/providers/types';
import { call, makeSite, pair } from '../backend/harness';

type FileLike =
  | 'row'
  | 'rows'
  | 'record'
  | 'records'
  | 'file'
  | 'fileHash'
  | 'fileName'
  | 'headers'
  | 'body'
  | 'content'
  | 'raw';

describe('P-13: the types a provider is given have no place to put file content', () => {
  it('a gated answer is a probe id, the pack probe text and a typed answer; the answer cannot be a string', () => {
    expectTypeOf<GatedAnswer>().toEqualTypeOf<{ probeId: string; probeText: string; answer: AnswerValue }>();
    expectTypeOf<AnswerValue>().toEqualTypeOf<boolean | number | number[]>();
    expectTypeOf<GatedHistory>().toEqualTypeOf<readonly GatedAnswer[]>();
    expectTypeOf<Extract<keyof GatedAnswer, FileLike>>().toEqualTypeOf<never>();
    expect(true).toBe(true);
  });

  it('what a provider receives is exactly: ticket text, the pack summary, gated history, the remaining budget', () => {
    expectTypeOf<keyof SuggestInput>().toEqualTypeOf<'ticketText' | 'pack' | 'history' | 'remainingBits'>();
    expectTypeOf<SuggestInput['history']>().toEqualTypeOf<GatedHistory>();
    expectTypeOf<keyof PackSummary>().toEqualTypeOf<'id' | 'symptom' | 'causes' | 'probes'>();
    expectTypeOf<Extract<keyof SuggestInput | keyof PackSummary, FileLike>>().toEqualTypeOf<never>();
    expectTypeOf<Parameters<ModelProvider['suggest']>>().toEqualTypeOf<[SuggestInput]>();
    expectTypeOf<Awaited<ReturnType<ModelProvider['suggest']>>>().toEqualTypeOf<Suggestion>();
    expect(true).toBe(true);
  });

  it('what a provider returns is only probe text, which goes through the parser, typer and gate like any other', () => {
    expectTypeOf<Suggestion>().toEqualTypeOf<{ probes: string[] }>();
    expect(true).toBe(true);
  });
});

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourcesUnder(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('P-13: the backend cannot reach file content or the evaluator at all', () => {
  const files = sourcesUnder('src').map((path) => ({ path, text: readFileSync(path, 'utf8') }));

  it('nothing in src/ imports the parsers, the browser-only evaluator entry, or names a record row', () => {
    expect(files.length).toBeGreaterThan(20);
    for (const { path, text } of files) {
      expect(text, path).not.toMatch(/from\s+['"]@veil\/parsers/);
      expect(text, path).not.toMatch(/from\s+['"]@veil\/core\/browser['"]/);
      expect(text, path).not.toMatch(/\bRecordRow\b/);
      expect(text, path).not.toMatch(/\bevaluate\s*\(/);
    }
  });

  it('provider code reads its key only from Forge variables, and no key or model name is a literal', () => {
    for (const { path, text } of files.filter((f) => f.path.includes('providers'))) {
      expect(text, path).not.toMatch(/\bsk-[A-Za-z0-9_-]{8,}/);
      expect(text, path).not.toMatch(/claude-(opus|sonnet|haiku)/i);
      expect(text, path).not.toMatch(/bearer\s+[A-Za-z0-9]{12,}/i);
    }
  });
});

describe('P-13: a whole agent run sends a model nothing the file could have contributed', () => {
  it('every request body is built from the pack, the ticket text, the answers and the budget; the file hash and the key never appear', async () => {
    const a = makeSite('a');
    const b = makeSite('b');
    const { orgA } = await pair(a, b);
    const FILE_HASH = 'e'.repeat(64);
    const TICKET = 'Customer reports being logged out every few minutes.';
    b.platform.jira.issues.set('ACME-12', {
      key: 'ACME-12',
      summary: TICKET,
      resolved: false,
      remainingSeconds: null,
      blockedBy: [],
      blocks: [],
    });
    b.env.ANTHROPIC_API_KEY = 'test-key-not-a-secret';
    b.env.VEIL_CLAUDE_MODEL = 'test-model';
    const bodies: string[] = [];
    const toA = b.platform.http.responder;
    b.platform.http.responder = (req) => {
      if (req.url.startsWith('https://api.anthropic.com/')) {
        bodies.push(req.body ?? '');
        return { status: 200, text: JSON.stringify({ content: [{ type: 'text', text: '{"probes":[]}' }] }) };
      }
      return toA(req);
    };

    // The data owner answers only the first two probes (keeping as many causes open as possible) and leaves the rest
    // unanswered. The planner counts every probe sent as used, so it runs out of probes with causes still open: that is
    // the moment it asks a model.
    const pack = loadPack();
    let candidates = initialCandidates(pack);
    for (let step = 0; step < 25; step++) {
      const next: { probeText?: string; diagnosis?: string } = await call(b, 'agent.next', {
        scope: 'ticket:ACME-12',
      });
      if (next.diagnosis !== undefined) break;
      if (next.probeText === undefined) throw new Error('neither a probe nor a diagnosis');
      const asked = pack.probes.find((pr) => pr.text === next.probeText);
      if (asked === undefined) throw new Error('the planner asked for a probe the pack does not have');
      const options = [...new Set(pack.causes.flatMap((c) => c.expect[asked.id] ?? []))];
      const keep = (v: AnswerValue): number => narrow(pack, candidates, asked.id, v).length;
      const value = options.reduce((best, v) => (keep(v) > keep(best) ? v : best), options[0] as AnswerValue);
      if (step < 2) candidates = narrow(pack, candidates, asked.id, value);
      const { probeId } = await call(b, 'probe.send', {
        partner: orgA,
        text: next.probeText,
        schemaId: 'har/1',
        scope: 'ticket:ACME-12',
      });
      if (step < 2) {
        expect(await call(a, 'gate.recordAnswer', { probeId, value, tick: 0, fileHash: FILE_HASH })).toEqual({
          ok: true,
        });
      }
    }

    expect(bodies.length).toBeGreaterThan(0); // the model was in fact asked, so the checks below are not vacuous
    for (const body of bodies) {
      expect(body).toContain(TICKET);
      expect(body).not.toContain(FILE_HASH);
      expect(body).not.toContain('test-key-not-a-secret');
      expect(body).not.toMatch(/fileHash|"rows"|"records"/);
    }
    expect(b.logs.join('\n')).not.toContain('test-key-not-a-secret');
  });
});
