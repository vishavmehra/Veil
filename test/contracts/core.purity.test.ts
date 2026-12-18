// P-8 (constraints §3, technical-doc §6, testing.md §3.7): core has no hidden inputs. Nothing in packages/core reads the
// clock, randomness, storage or the network, and nothing imports a package, so the guarantees can be tested as pure
// functions. Lint can be disabled by a comment; this test cannot be silenced without touching a protected file.
//
// The scan reads the syntax tree, so a word in a comment or a string is not a hit and a hit cannot hide in one.
// Property names are not hits either: `row.process` or `{ performance: 1 }` is a name, not the global.
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decide } from '../../packages/core/src/gate/decide';
import { charge } from '../../packages/core/src/ledger/ledger';
import { evaluate } from '../../packages/core/src/probe/evaluator';
import { parseProbe } from '../../packages/core/src/probe/parser';
import { typeProbe } from '../../packages/core/src/probe/typer';
import { HAR_SCHEMA, probeOf } from './har-gen';
import { CORE_SOURCES, coreFile } from './support';

const FORBIDDEN_GLOBALS = new Set([
  'Date',
  'fetch',
  'console',
  'process',
  'performance',
  'crypto',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'XMLHttpRequest',
  'WebSocket',
  'window',
  'document',
  'navigator',
  'location',
  'globalThis',
  'self',
  'eval',
  'require',
]);

/** Every hit in one parsed file, as "path:line what". */
function scanSource(path: string, sf: ts.SourceFile): string[] {
  const hits: string[] = [];
  const at = (n: ts.Node, what: string) =>
    hits.push(`${path}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${what}`);

  const visit = (n: ts.Node): void => {
    const parent = n.parent;
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      const spec = n.moduleSpecifier;
      if (spec !== undefined && ts.isStringLiteral(spec) && !spec.text.startsWith('.')) at(n, `non-relative import "${spec.text}"`);
    } else if (ts.isImportEqualsDeclaration(n)) {
      at(n, 'import = require');
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      at(n, 'dynamic import');
    } else if (ts.isImportTypeNode(n)) {
      const lit = ts.isLiteralTypeNode(n.argument) ? n.argument.literal : undefined;
      if (lit === undefined || !ts.isStringLiteral(lit) || !lit.text.startsWith('.')) at(n, 'import() type from a package');
    } else if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Function') {
      at(n, 'new Function');
    } else if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) {
      at(n, 'import.meta');
    } else if (ts.isIdentifier(n)) {
      const isName =
        (ts.isPropertyAccessExpression(parent) && parent.name === n) ||
        (ts.isQualifiedName(parent) && parent.right === n) ||
        ((ts.isPropertyAssignment(parent) ||
          ts.isPropertySignature(parent) ||
          ts.isPropertyDeclaration(parent) ||
          ts.isMethodDeclaration(parent) ||
          ts.isMethodSignature(parent) ||
          ts.isGetAccessor(parent) ||
          ts.isSetAccessor(parent) ||
          ts.isEnumMember(parent)) &&
          parent.name === n);
      if (!isName && FORBIDDEN_GLOBALS.has(n.text)) at(n, `\`${n.text}\``);
      if (n.text === 'Math') {
        // Only deterministic members of Math may be used; `Math.random`, `Math[...]` and a bare `Math` are hits.
        const ok = ts.isPropertyAccessExpression(parent) && parent.expression === n && parent.name.text !== 'random';
        if (!ok) at(n, 'Math.random or an indirect use of Math');
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

const scan = (path: string): string[] => scanSource(path, coreFile(path));
const scanText = (code: string): string[] =>
  scanSource('x.ts', ts.createSourceFile('x.ts', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS));

describe('core has no hidden inputs: the source (P-8)', () => {
  const files = Object.keys(CORE_SOURCES).sort();

  it('scans the whole of packages/core/src, not an empty or partial list', () => {
    expect(files.length).toBeGreaterThan(40);
    for (const f of ['gate/decide.ts', 'probe/typer.ts', 'probe/evaluator.ts', 'ledger/ledger.ts', 'api/resolvers.ts', 'config.ts']) {
      expect(files).toContain(f);
    }
  });

  it('imports nothing but relative paths: no package, no node:*, no @forge/*, no react, no dynamic import or require', () => {
    const hits = files.flatMap(scan).filter((h) => /import|require/.test(h));
    expect(hits).toEqual([]);
  });

  it('never uses Date, Math.random, fetch, console, crypto, performance, timers, process, storage or other ambient globals', () => {
    const hits = files.flatMap(scan).filter((h) => !/import|require/.test(h));
    expect(hits).toEqual([]);
  });

  it('the scanner itself finds each kind of hit it is meant to find, and ignores names, comments and strings', () => {
    const kinds = (code: string) => scanText(code).map((h) => h.replace(/^x\.ts:\d+ /, ''));
    expect(kinds('const t = Date.now();')).toEqual(['`Date`']);
    expect(kinds('const t = new Date();')).toEqual(['`Date`']);
    expect(kinds('const r = Math.random();')).toEqual(['Math.random or an indirect use of Math']);
    expect(kinds("const r = Math['random']();")).toEqual(['Math.random or an indirect use of Math']);
    expect(kinds('const m = Math;')).toEqual(['Math.random or an indirect use of Math']);
    expect(kinds('fetch(u); console.log(1); process.env; performance.now(); crypto.getRandomValues(b);')).toEqual([
      '`fetch`',
      '`console`',
      '`process`',
      '`performance`',
      '`crypto`',
    ]);
    expect(kinds('setTimeout(f, 1); localStorage.getItem(k); globalThis.x;')).toEqual([
      '`setTimeout`',
      '`localStorage`',
      '`globalThis`',
    ]);
    expect(kinds("import fs from 'node:fs';")).toEqual(['non-relative import "node:fs"']);
    expect(kinds("import { x } from '@forge/api';")).toEqual(['non-relative import "@forge/api"']);
    expect(kinds("export { y } from 'react';")).toEqual(['non-relative import "react"']);
    expect(kinds("const m = await import('./a');")).toEqual(['dynamic import']);
    expect(kinds("const m = require('x');")).toEqual(['`require`']);
    expect(kinds("import { a } from './a'; import type { B } from '../b';")).toEqual([]);
    expect(kinds('const a = Math.floor(2.5) + Math.max(1, 2); row.process; ({ performance: 1 });')).toEqual([]);
    expect(kinds('// Date.now() console.log fetch\nconst s = "Date.now() process.env";')).toEqual([]);
  });
});

// ---- the same claim, at run time -----------------------------------------------------------------------

afterEach(() => vi.restoreAllMocks());

/** Run `fn` with every ambient source of time, randomness or network made to throw. Assertions stay outside. */
function trapped<T>(fn: () => T): T {
  const boom = (what: string) => () => {
    throw new Error(`core read a hidden input: ${what}`);
  };
  vi.spyOn(Date, 'now').mockImplementation(boom('Date.now'));
  vi.spyOn(Math, 'random').mockImplementation(boom('Math.random'));
  vi.spyOn(performance, 'now').mockImplementation(boom('performance.now'));
  vi.spyOn(globalThis, 'fetch').mockImplementation(boom('fetch'));
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(boom('crypto.getRandomValues'));
  try {
    return fn();
  } finally {
    vi.restoreAllMocks();
  }
}

describe('core has no hidden inputs: at run time (P-8)', () => {
  const text = 'from requests where header("cookie") == "c" and status >= 400 return count() in buckets [0, 1, 5]';
  const probe = probeOf(text);
  const rows = [
    { status: 401, start_ms: 0, 'header.cookie': 'c' },
    { status: 200, start_ms: 5, 'header.cookie': 'd' },
  ];
  const accounts = {
    ticket: { partner: probe.sender, scope: 'ticket:T-1', budgetBits: 16, spentBits: 0, entries: [] },
    relationship: { partner: probe.sender, scope: 'relationship', budgetBits: 64, spentBits: 0, entries: [] },
  };
  const path = () => {
    const ast = parseProbe(text);
    const typed = typeProbe(probe, ast, HAR_SCHEMA);
    return {
      ast,
      typed,
      decision: decide(probe, HAR_SCHEMA, accounts, () => true),
      charged: charge(accounts, typed.costBits, probe.id, '2026-12-17T10:00:00.000Z'),
      answer: evaluate(typed, rows, HAR_SCHEMA),
    };
  };

  it('parse, type, decide, charge and evaluate give the same result twice and need no clock, randomness or network', () => {
    const first = trapped(path);
    const second = trapped(path);
    expect(second).toEqual(first);
    expect(first.decision).toEqual({ kind: 'release', costBits: 2 }); // Secret filter, 3 buckets: ceil(log2 3) bits
    expect(first.answer).toBe(1); // one match: bucket index 1
  });

  it('the trap works: a function that read the clock would throw inside it', () => {
    expect(() => trapped(() => Date.now())).toThrow('hidden input');
    expect(() => trapped(() => Math.random())).toThrow('hidden input');
    expect(() => trapped(() => performance.now())).toThrow('hidden input');
    expect(() => Date.now()).not.toThrow(); // restored afterwards
  });
});
