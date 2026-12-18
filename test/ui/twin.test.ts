/// <reference types="vite/client" />
// The synthetic twin as the vendor's panel uses it (p2-synthetic-twin). The one thing to get right is that a twin answer
// can never be taken for a real one: it has its own type, it is drawn in its own block with a fixed label, and the code
// that makes it has no way to call a resolver, so nothing is charged and nothing is recorded.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import type { AnswerItem } from '@veil/core';
import { TWIN_RECORDS } from '@veil/core';
import { TwinResult } from '../../static/panel/TwinResult';
import { COPY, t } from '../../static/shared/copy';
import { HOSTILE_EMAIL, HOSTILE_TOKEN } from '../../static/shared/demo';
import { runOnTwin } from '../../static/shared/twin';
import type { TwinAnswer, TwinRun } from '../../static/shared/twin';

// A resolver call from the twin path would go through the bridge. Replace it with spies so any call is caught.
const bridge = vi.hoisted(() => ({ forgeInvoke: vi.fn(), invoke: vi.fn(), readFrameContext: vi.fn() }));
vi.mock('../../static/shared/bridge', () => bridge);

const PUBLIC_PROBE = 'from requests where status == 401 return count() in buckets [0, 1, 5, 20]';
const SECRET_PROBE = 'from requests where kind == "api" return same(first.header("cookie"), last.header("cookie")) as bool';
const answerOf = (run: TwinRun): TwinAnswer => {
  if (run.kind !== 'answer') throw new Error(`expected an answer, got ${run.kind}`);
  return run;
};

describe('runOnTwin', () => {
  it('answers a probe the gate would release, on a made-up file, and says how it was made', () => {
    const run = answerOf(runOnTwin(PUBLIC_PROBE, 'har/1', 1));
    expect(run.synthetic).toBe(true);
    expect(run.seed).toBe(1);
    expect(run.records).toBe(TWIN_RECORDS);
    expect(typeof run.value).toBe('number');
    expect(run.line).not.toBe('');
  });

  it('gives the same answer for the same seed, and other seeds give other files', () => {
    expect(runOnTwin(PUBLIC_PROBE, 'har/1', 5)).toEqual(runOnTwin(PUBLIC_PROBE, 'har/1', 5));
    const values = new Set(Array.from({ length: 30 }, (_, i) => answerOf(runOnTwin(PUBLIC_PROBE, 'har/1', i + 1)).value));
    expect(values.size).toBeGreaterThan(1);
  });

  it('runs a question that costs a bit on a real file without costing anything here', () => {
    const run = answerOf(runOnTwin(SECRET_PROBE, 'har/1', 3));
    expect(typeof run.value).toBe('boolean');
    expect(Object.keys(run)).not.toContain('costBits');
  });

  it('gives a probe the columns it names, so a header it asks about exists in some rows', () => {
    const run = answerOf(runOnTwin('from requests where has_header("x-trace-id") == 1 return exists() as bool', 'har/1', 2));
    expect(run.value).toBe(true);
  });

  it('runs a lines probe on a lines file', () => {
    const run = answerOf(runOnTwin('from lines where level == "error" return count() in buckets [0, 1, 5]', 'lines/1', 4));
    expect(run.synthetic).toBe(true);
    expect(typeof run.value).toBe('number');
  });

  it('refuses without running what the gate would refuse, and says so as a refusal', () => {
    for (const text of [HOSTILE_TOKEN, HOSTILE_EMAIL, 'return nonsense', '']) {
      const run = runOnTwin(text, 'har/1', 1);
      expect(run.kind, text).toBe('refused');
      expect(run.synthetic).toBe(true);
      if (run.kind === 'refused') expect(run.rule).toBeTruthy();
    }
    expect(runOnTwin(PUBLIC_PROBE, 'nope/9', 1).kind).toBe('refused');
  });
});

describe('a twin answer is not a real answer', () => {
  it('has its own type: it is not an AnswerItem and carries none of what makes an answer real', () => {
    const run = answerOf(runOnTwin(PUBLIC_PROBE, 'har/1', 1));
    // @ts-expect-error a twin answer lacks probeId, probeText, costBits and tick, so it cannot stand in for a real one
    const real: AnswerItem = run;
    expect(real).toBeDefined();
    for (const key of ['probeId', 'probeText', 'costBits', 'tick', 'fileHash']) expect(Object.keys(run), key).not.toContain(key);
    expect(run.synthetic).toBe(true);
  });

  it('calls no resolver while it runs: the bridge is never touched', () => {
    for (const text of [PUBLIC_PROBE, SECRET_PROBE, HOSTILE_TOKEN, 'junk']) runOnTwin(text, 'har/1', 1);
    expect(bridge.forgeInvoke).not.toHaveBeenCalled();
    expect(bridge.invoke).not.toHaveBeenCalled();
  });

  it('makes no network request', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      runOnTwin(PUBLIC_PROBE, 'har/1', 1);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // The files that make and draw a twin answer. None may reach a resolver, the bridge, the store of sent questions,
  // or the polling that reads answers: so none can write a ledger entry, a transcript line or an answer.
  const RAW = import.meta.glob(['../../static/shared/twin.ts', '../../static/panel/TwinResult.tsx', '../../static/panel/TwinBox.tsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  const FORBIDDEN_IDS = ['invoke', 'forgeInvoke', 'Invoke', 'rememberSent', 'sentProbes', 'knownPartners', 'usePoll', 'readFrameContext', 'fetch'];
  const FORBIDDEN_MODULES = /(^|\/)(bridge|store|hooks|engine|transcript|received-bounds|site-reads)$/;
  const RESOLVER_NAME = /^(gate|probe|ledger|answers|agent|log|partner|transcript|schedule)\./;

  it('has the three files, and none of them names a resolver, the bridge or the store', () => {
    expect(Object.keys(RAW)).toHaveLength(3);
    for (const [path, text] of Object.entries(RAW)) {
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const hits: string[] = [];
      const visit = (n: ts.Node): void => {
        if (ts.isIdentifier(n) && FORBIDDEN_IDS.includes(n.text)) hits.push(`identifier ${n.text}`);
        if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined && ts.isStringLiteral(n.moduleSpecifier)) {
          if (FORBIDDEN_MODULES.test(n.moduleSpecifier.text)) hits.push(`import ${n.moduleSpecifier.text}`);
        }
        if (ts.isStringLiteralLike(n) && RESOLVER_NAME.test(n.text)) hits.push(`resolver name ${n.text}`);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      expect(hits, path).toEqual([]);
    }
  });

  it('the scan itself catches what it is meant to catch', () => {
    const sf = ts.createSourceFile('x.ts', "import { forgeInvoke } from './bridge'; forgeInvoke('gate.recordAnswer', {});", ts.ScriptTarget.ES2022, true);
    const hits: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && FORBIDDEN_IDS.includes(n.text)) hits.push(n.text);
      if (ts.isStringLiteralLike(n) && (RESOLVER_NAME.test(n.text) || FORBIDDEN_MODULES.test(n.text))) hits.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(hits).toEqual(['forgeInvoke', './bridge', 'forgeInvoke', 'gate.recordAnswer']);
  });
});

describe('TwinResult: how a twin answer is drawn', () => {
  const html = (run: TwinRun): string => renderToStaticMarkup(createElement(TwinResult, { run }));
  const escaped = (text: string): string => text.replace(/'/g, '&#x27;'); // what the renderer does to an apostrophe

  it('always carries the fixed label and the marker, for an answer, a refusal and a failure', () => {
    const runs: TwinRun[] = [
      runOnTwin(PUBLIC_PROBE, 'har/1', 1),
      runOnTwin(HOSTILE_TOKEN, 'har/1', 1),
      { synthetic: true, kind: 'failed' },
    ];
    for (const run of runs) {
      const out = html(run);
      expect(out, run.kind).toContain('data-synthetic="true"');
      expect(out, run.kind).toContain(escaped(t('tx.twin.label')));
    }
  });

  it('shows the answer in words, the seed and the record count, and no cost or tick', () => {
    const run = answerOf(runOnTwin(PUBLIC_PROBE, 'har/1', 7));
    const out = html(run);
    expect(out).toContain(run.line);
    expect(out).toContain(t('tx.twin.basis', { s: 7, n: TWIN_RECORDS }));
    expect(out).not.toMatch(/bits?\b/i);
  });

  it('shows a refusal with the gate\'s own reason, and says nothing was run', () => {
    const out = html(runOnTwin(HOSTILE_EMAIL, 'har/1', 1));
    expect(out).toContain(t('tx.twin.refused'));
    expect(out).toContain(t('tx.status.refused'));
  });

  it('is never rendered with the words of a real answer: no "Released", no cost lozenge', () => {
    const out = html(runOnTwin(PUBLIC_PROBE, 'har/1', 1));
    expect(out).not.toContain(t('tx.status.released'));
    expect(out).not.toContain('vl-item');
  });

  it('uses copy that claims nothing about the customer\'s file', () => {
    expect(COPY['tx.twin.label']).toBe("Synthetic — not the customer's data, says nothing about their file.");
    expect(COPY['tx.twin.note']).toMatch(/made-up|made up/);
  });
});
