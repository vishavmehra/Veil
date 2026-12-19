// Resolver list extended to 22 with owner approval on 2026-12-17 (partner.list, gate.getPolicy), and to 28 on 2026-12-18 by
// names only: `log.processProof` (P2 process and absence proofs), `log.events`, `log.export` (P1 single-event disclosure,
// D-65) and `inspector.exportSigned`, `inspector.close`, `schedule.exportDate` (signed transcript export and closing).
// Extended to 29 on 2026-12-18 by `log.disclose` (send one event; owner approved 2026-12-18). Adding only; nothing removed or loosened.
// Extended to 30 on 2026-12-18 by `agent.claim` (P1 item 11, the model route of English-to-claim; owner approved 2026-12-18). Adding only.
// Extended to 31 on 2026-12-18 by `probe.askCheaper` (least-disclosure request, design-doc §8.2; owner approved 2026-12-18). Adding only.
// Extended to 32 on 2026-12-19 by `inspector.entry` (live check 3, N1: one Inspector row's own text; owner approvals in force 2026-12-18). Adding only.
// Extended to 33 on 2026-12-19 by `partner.remove` (live check 3, N4: an administrator removes a partner; same approvals). Adding only.
// Extended to 34 on 2026-12-19 by `partner.setName` (an administrator gives a paired site a display name; owner approved 2026-12-19 14:00 IST). Adding only.
// I-1 and D-40 (technical-doc §4.1, testing.md §3.8): no resolver request can carry file content. The browser calls the
// backend only with ids, probe text, bounded answer values, hashes and numbers. The list of resolvers is the P0 table of
// technical-doc §4.1 as amended by D-28 (label overrides), D-31 (the backend builds the commitment) and D-38 (the inbox
// carries decisions): those decisions changed request and response shapes, not the names.
//
// Two independent guards on the request types: the compiler (`Violates` walks the real types) and a scan of the
// declarations that the request types reach (so a violation also fails when only vitest is run).
import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { RESOLVER_NAMES } from '../../packages/core/src/api/resolvers';
import type { ResolverName, ResolverRequest } from '../../packages/core/src/api/resolvers';
import type { RecordRow } from '../../packages/core/src/types/labels';
import type { Probe } from '../../packages/core/src/types/probe';
import type { BoundProof } from '../../packages/core/src/types/schedule';
import { CORE_SOURCES, coreFile, type Violates } from './support';

/** technical-doc §4.1, in table order: the complete P0 list. */
const DOCUMENTED = [
  'gate.decide',
  'gate.recordAnswer',
  'probe.send',
  'probe.inbox',
  'answers.list',
  'gate.setPolicy',
  'gate.getPolicy',
  'ledger.get',
  'ledger.setBudget',
  'schedule.request',
  'schedule.commit',
  'schedule.refresh',
  'inspector.export',
  'log.head',
  'log.processProof',
  'log.events',
  'log.export',
  'log.disclose',
  'schedule.snapshot',
  'schedule.submit',
  'partner.invite',
  'partner.join',
  'partner.confirm',
  'partner.list',
  'inspector.timeline',
  'agent.next',
  'agent.claim',
  // Added after the P0 table (transcript-export task, recorded as a decision): signed export, closing an exchange, date file.
  'inspector.exportSigned',
  'inspector.close',
  'schedule.exportDate',
  // Least-disclosure request (owner approved 2026-12-18): the data owner asks for a cheaper form of a question by its id.
  'probe.askCheaper',
  // Live check 3, N1 (2026-12-19): the drawer reads one row's question and answer by its id, with no ticket filter.
  'inspector.entry',
  // Live check 3, N4 (2026-12-19): the data owner's administrator removes a partner and releases its ticket bindings.
  'partner.remove',
  // 2026-12-19 14:00 IST (owner approved): an administrator gives a paired site a display name. A label on this site only.
  'partner.setName',
] as const;

describe('the resolver list (technical-doc §4.1)', () => {
  it('is exactly the documented thirty-four, once each', () => {
    expect([...RESOLVER_NAMES].sort()).toEqual([...DOCUMENTED].sort());
    expect(new Set(RESOLVER_NAMES).size).toBe(34);
  });

  it('is frozen, so it cannot grow at run time', () => {
    expect(Object.isFrozen(RESOLVER_NAMES)).toBe(true);
  });

  it('is the set of names the request types are defined for: adding a resolver without updating this test fails here', () => {
    expectTypeOf<ResolverName>().toEqualTypeOf<(typeof DOCUMENTED)[number]>();
  });
});

// ---- the compiler -------------------------------------------------------------------------------------

type Offenders = { [N in ResolverName]: Violates<ResolverRequest<N>> extends true ? N : never }[ResolverName];

describe('no request type can carry file content: the types', () => {
  it('has no offender among the thirty-four request types', () => {
    expectTypeOf<Offenders>().toBeNever();
  });

  it('the checker detects what it is meant to detect (negative controls)', () => {
    expectTypeOf<Violates<{ probe: Probe; rows: RecordRow[] }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ row: RecordRow }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ file: Uint8Array }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ file: ArrayBuffer }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ file: Blob }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ a: { b: { c: RecordRow[] } } }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ value: number | string | null }>>().toEqualTypeOf<true>(); // an opaque record cell
    expectTypeOf<Violates<{ value: unknown }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ value: object }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ value?: Record<string, unknown> }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ probe: Probe; scope: string; n: number; ok: boolean; v: number[] | boolean }>>().toEqualTypeOf<false>();
  });

  it('the one exemption is the snarkjs proof object inside a BoundProof, and nothing else that is unknown', () => {
    expectTypeOf<Violates<{ partner: string; proof: BoundProof }>>().toEqualTypeOf<false>();
    expectTypeOf<Violates<{ proof: unknown }>>().toEqualTypeOf<true>();
    expectTypeOf<Violates<{ proof: BoundProof & { extra: unknown } }>>().toEqualTypeOf<true>();
    expectTypeOf<BoundProof['proof']>().toBeUnknown();
  });
});

// ---- the declarations the request types reach ---------------------------------------------------------

const BINARY = /^(RecordRow|Blob|File|Buffer|FormData|ReadableStream|DataView|ArrayBuffer|SharedArrayBuffer|ArrayBufferView|(Big)?(Uint|Int|Float)\d+(Clamped)?Array)$/;
const CONTENT_NAMES = /^(rows?|records?|content|bytes|blob|buffer|file|files|payload|raw|body)$/i;

interface Decl {
  path: string;
  node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration;
}

const declarations = new Map<string, Decl[]>();
for (const path of Object.keys(CORE_SOURCES)) {
  for (const s of coreFile(path).statements) {
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) {
      declarations.set(s.name.text, [...(declarations.get(s.name.text) ?? []), { path, node: s }]);
    }
  }
}

/** Every problem found in a type node and in the declarations it names, followed transitively. */
function problems(root: ts.Node, rootPath: string): string[] {
  const found: string[] = [];
  const seen = new Set<ts.Node>();
  const visit = (n: ts.Node, path: string): void => {
    const here = `${path}:${coreFile(path).getLineAndCharacterOfPosition(n.getStart(coreFile(path))).line + 1}`;
    // BoundProof.proof is the one documented `unknown`: a snarkjs proof object holds curve points, not file content.
    if (ts.isInterfaceDeclaration(n) && n.name.text === 'BoundProof') {
      n.members.filter((m) => !(ts.isPropertySignature(m) && m.name.getText() === 'proof')).forEach((m) => visit(m, path));
      return;
    }
    if (n.kind === ts.SyntaxKind.AnyKeyword || n.kind === ts.SyntaxKind.UnknownKeyword || n.kind === ts.SyntaxKind.ObjectKeyword) {
      found.push(`${here} a type that admits anything (${ts.SyntaxKind[n.kind]})`);
    }
    if (ts.isPropertySignature(n) && CONTENT_NAMES.test(n.name.getText())) {
      found.push(`${here} a field named like file content: ${n.name.getText()}`);
    }
    if (ts.isTypeReferenceNode(n) || ts.isExpressionWithTypeArguments(n)) {
      const name = ts.isTypeReferenceNode(n) ? n.typeName.getText() : n.expression.getText();
      if (BINARY.test(name)) found.push(`${here} ${name}`);
      for (const d of declarations.get(name) ?? []) {
        if (!seen.has(d.node)) {
          seen.add(d.node);
          visit(d.node, d.path);
        }
      }
    }
    ts.forEachChild(n, (c) => visit(c, path));
  };
  visit(root, rootPath);
  return found;
}

/** The `req` type node of every row of `ResolverTable`, by resolver name. */
function requestNodes(): Map<string, ts.TypeNode> {
  const table = coreFile('api/resolvers.ts').statements.find(
    (s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === 'ResolverTable',
  );
  const out = new Map<string, ts.TypeNode>();
  for (const m of table?.members ?? []) {
    if (!ts.isPropertySignature(m) || m.type === undefined || !ts.isTypeLiteralNode(m.type)) continue;
    const name = ts.isStringLiteral(m.name) ? m.name.text : m.name.getText();
    const req = m.type.members.find((x): x is ts.PropertySignature => ts.isPropertySignature(x) && x.name.getText() === 'req');
    if (req?.type !== undefined) out.set(name, req.type);
  }
  return out;
}

describe('no request type can carry file content: the declarations', () => {
  const requests = requestNodes();

  it('finds a request type for every documented resolver and for no other', () => {
    expect([...requests.keys()].sort()).toEqual([...DOCUMENTED].sort());
  });

  it('reaches no record, binary type, content-named field, any, unknown or object from any request type', () => {
    const all = [...requests].flatMap(([name, node]) => problems(node, 'api/resolvers.ts').map((p) => `${name}: ${p}`));
    expect(all).toEqual([]);
  });

  it('the scan sees through the types a request names (Probe, BoundProof, Head and the rest)', () => {
    const reach = (name: string): number => problems(requests.get(name) as ts.TypeNode, 'api/resolvers.ts').length;
    expect(reach('gate.decide')).toBe(0);
    expect(reach('schedule.submit')).toBe(0);
    const decl = (name: string) => declarations.get(name)?.length ?? 0;
    expect(decl('Probe')).toBe(1);
    expect(decl('BoundProof')).toBe(1);
    expect(decl('RecordRow')).toBe(1);
  });

  it('the scan detects a violation planted in a request, in a declaration it names, and in the exempt type', () => {
    const plant = (code: string): string[] => {
      const sf = ts.createSourceFile('t.ts', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
      const decl = sf.statements[0] as ts.TypeAliasDeclaration;
      return problems(decl.type, 'api/resolvers.ts');
    };
    expect(plant('type R = { probe: Probe; rows: RecordRow[] };').length).toBeGreaterThanOrEqual(2);
    expect(plant('type R = { data: Uint8Array };')).toHaveLength(1);
    expect(plant('type R = { v: unknown };')).toHaveLength(1);
    expect(plant('type R = { v: any };')).toHaveLength(1);
    expect(plant('type R = { content: string };')).toHaveLength(1);
    expect(plant('type R = { probe: Probe; scope: string };')).toHaveLength(0);
  });
});
