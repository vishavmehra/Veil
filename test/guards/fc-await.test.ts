/// <reference types="vite/client" />
// Un-awaited fc.assert (see docs/plans/agent-notes/test-await.md). fast-check 5 types `assert` as Promise<void> for
// EVERY property, a plain `fc.property` included, and reports a failing property by rejecting that Promise. A bare
// `fc.assert(...)` statement drops it: the test shows as passed and the failure is only an unhandled rejection that
// fails the whole run with no test named. So every `fc.assert` must be awaited or returned. Lint cannot see this
// without type information; this scan reads the syntax tree of every file under test/ (comments and strings are not
// code, so a mention is not a hit).
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob('../**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

/** Local names that mean fast-check's `assert`: `fc` in `fc.assert` (namespace or default import) and a bare `assert`. */
function assertNames(sf: ts.SourceFile): { namespaces: Set<string>; direct: Set<string> } {
  const namespaces = new Set<string>();
  const direct = new Set<string>();
  for (const s of sf.statements) {
    if (
      !ts.isImportDeclaration(s) ||
      !ts.isStringLiteral(s.moduleSpecifier) ||
      s.moduleSpecifier.text !== 'fast-check'
    )
      continue;
    const clause = s.importClause;
    if (!clause) continue;
    if (clause.name) namespaces.add(clause.name.text);
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) namespaces.add(named.name.text);
    if (named && ts.isNamedImports(named)) {
      for (const e of named.elements)
        if ((e.propertyName ?? e.name).text === 'assert') direct.add(e.name.text);
    }
  }
  return { namespaces, direct };
}

/** One entry per `fc.assert(...)` call in `text`: its line, and whether its Promise is dropped (bare or `void`). */
function scan(file: string, text: string): { line: number; dropped: boolean }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const { namespaces, direct } = assertNames(sf);
  const out: { line: number; dropped: boolean }[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const f = n.expression;
      const isAssert =
        (ts.isPropertyAccessExpression(f) &&
          ts.isIdentifier(f.expression) &&
          namespaces.has(f.expression.text) &&
          f.name.text === 'assert') ||
        (ts.isIdentifier(f) && direct.has(f.text));
      if (isAssert) {
        let p: ts.Node = n.parent;
        while (ts.isParenthesizedExpression(p)) p = p.parent;
        out.push({
          line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          dropped: ts.isExpressionStatement(p) || ts.isVoidExpression(p),
        });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const HEAD = "import * as fc from 'fast-check';\n";
const dropped = (code: string): number => scan('x.ts', code).filter((c) => c.dropped).length;

describe('guard: every fc.assert is awaited or returned', () => {
  it('no test file drops the Promise of an fc.assert', () => {
    let calls = 0;
    const offenders: string[] = [];
    for (const [file, text] of Object.entries(SOURCES)) {
      for (const c of scan(file, text)) {
        calls++;
        if (c.dropped) offenders.push(`${file.slice(3)}:${c.line}`);
      }
    }
    expect(Object.keys(SOURCES).length, 'the glob found the test files').toBeGreaterThan(100);
    expect(calls, 'the scan found fc.assert calls to judge').toBeGreaterThan(50);
    expect(offenders, 'write `await fc.assert(...)` in an async test').toEqual([]);
  });

  it('flags a bare fc.assert, a sync property included, and a void one', () => {
    expect(dropped(HEAD + "it('a', () => { fc.assert(fc.property(fc.nat(), (n) => n >= 0)); });")).toBe(1);
    expect(
      dropped(HEAD + "it('a', async () => { fc.assert(fc.asyncProperty(fc.nat(), async (n) => n >= 0)); });"),
    ).toBe(1);
    expect(dropped(HEAD + "it('a', () => { void fc.assert(fc.property(fc.nat(), () => true)); });")).toBe(1);
    expect(dropped(HEAD + "it('a', () => { (fc.assert(fc.property(fc.nat(), () => true))); });")).toBe(1);
  });

  it('flags a bare assert whatever the import is called', () => {
    expect(
      dropped(
        "import * as fastCheck from 'fast-check';\nfastCheck.assert(fastCheck.property(fastCheck.nat(), () => true));",
      ),
    ).toBe(1);
    expect(dropped("import fc from 'fast-check';\nfc.assert(fc.property(fc.nat(), () => true));")).toBe(1);
    expect(
      dropped(
        "import { assert as check, property, nat } from 'fast-check';\ncheck(property(nat(), () => true));",
      ),
    ).toBe(1);
  });

  it('accepts an awaited, returned or kept Promise', () => {
    expect(
      dropped(HEAD + "it('a', async () => { await fc.assert(fc.property(fc.nat(), () => true)); });"),
    ).toBe(0);
    expect(
      dropped(HEAD + "it('a', async () => { await (fc.assert(fc.property(fc.nat(), () => true))); });"),
    ).toBe(0);
    expect(dropped(HEAD + "it('a', () => { return fc.assert(fc.property(fc.nat(), () => true)); });")).toBe(
      0,
    );
    expect(dropped(HEAD + "it('a', () => fc.assert(fc.property(fc.nat(), () => true)));")).toBe(0);
    expect(
      dropped(
        HEAD + "it('a', async () => { const p = fc.assert(fc.property(fc.nat(), () => true)); await p; });",
      ),
    ).toBe(0);
    expect(
      dropped(HEAD + "it('a', () => Promise.all([fc.assert(fc.property(fc.nat(), () => true))]));"),
    ).toBe(0);
  });

  it('does not mistake other calls and mentions for fast-check assert', () => {
    expect(
      scan('x.ts', HEAD + "// fc.assert(x)\nconst s = 'fc.assert(x)';\nassert(true);\nother.assert(1);"),
    ).toEqual([]);
    expect(scan('x.ts', "import * as chai from 'chai';\nchai.assert(true);")).toEqual([]);
  });
});
