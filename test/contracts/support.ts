/// <reference types="vite/client" />
// Shared support for the protected contract tests (docs/testing.md §3). Read-only helpers, no assertions here.
// This file sits under test/contracts/ on purpose: a helper that a guarantee depends on is protected too.
import ts from 'typescript';
import type { RecordRow } from '../../packages/core/src/types/labels';

// ---- the source of packages/core -----------------------------------------------------------------------
// `@types/node` is not installed, so tests read source text through Vite instead of node:fs.

const PREFIX = '../../packages/core/src/';
const RAW = import.meta.glob('../../packages/core/src/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Source text of every `.ts` file under packages/core/src, keyed by its path below that folder ("gate/decide.ts"). */
export const CORE_SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(RAW).map(([path, text]) => [path.slice(PREFIX.length), text]),
);

const parsed = new Map<string, ts.SourceFile>();

/** The syntax tree of one core file (cached). Comments and string contents are not nodes, so scans cannot trip on them. */
export function coreFile(path: string): ts.SourceFile {
  const hit = parsed.get(path);
  if (hit) return hit;
  const text = CORE_SOURCES[path];
  if (text === undefined) throw new Error(`contracts: no core source named ${path}`);
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  parsed.set(path, sf);
  return sf;
}

/** Module specifiers of a file's static imports and re-exports, type-only ones included. */
export function staticSpecifiers(path: string): string[] {
  const out: string[] = [];
  for (const s of coreFile(path).statements) {
    if (
      (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) &&
      s.moduleSpecifier !== undefined &&
      ts.isStringLiteral(s.moduleSpecifier)
    ) {
      out.push(s.moduleSpecifier.text);
    }
  }
  return out;
}

/** Resolve a relative specifier the way the bundler does for core: `<p>.ts` or `<p>/index.ts`. */
export function resolveRelative(from: string, spec: string): string | undefined {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const base = parts.join('/');
  return [`${base}.ts`, `${base}/index.ts`].find((c) => c in CORE_SOURCES);
}

/** Every core file reachable from `entry` through relative imports, `entry` included. */
export function transitiveImports(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    for (const spec of staticSpecifiers(file)) {
      const next = spec.startsWith('.') ? resolveRelative(file, spec) : undefined;
      if (next !== undefined && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

// ---- type-level: "this type can carry file content" ----------------------------------------------------
// `Violates<T>` is `true` when T is, or contains at any depth, a record, binary data, an opaque record cell, or a
// type that admits anything (`any`, `unknown`, `object`, `{}`). Types are compared for identity (not assignability),
// because `{ kind: 'bool' }` is assignable to `Record<string, string | number | null>` and would be a false alarm.
// Depth is capped and an exhausted cap counts as a violation: a type too deep to inspect is not proven safe.

type Equals<A, B> =
  (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
type IsAny<T> = 0 extends 1 & T ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;
type Binary = ArrayBuffer | SharedArrayBuffer | ArrayBufferView | Blob;
type Cell = RecordRow[string];
type Deeper<D extends unknown[]> = [...D, 0];

type Bad<T, D extends unknown[] = []> = D['length'] extends 7
  ? true
  : IsAny<T> extends true
    ? true
    : IsUnknown<T> extends true
      ? true
      : [T] extends [never]
        ? false
        : Equals<T, RecordRow> extends true
          ? true
          : Equals<T, Cell> extends true
            ? true
            : Equals<T, object> extends true
              ? true
              : Equals<T, {}> extends true // eslint-disable-line @typescript-eslint/no-empty-object-type
                ? true
                : T extends Binary
                  ? true
                  : T extends (...args: infer P) => infer R
                    ? Bad<P, Deeper<D>> | Bad<R, Deeper<D>>
                    : T extends readonly unknown[]
                      ? Bad<T[number], Deeper<D>>
                      : T extends object
                        ? ObjectBad<T, D>
                        : false;

// The one documented exemption: `BoundProof.proof` is the snarkjs proof object, which holds curve points, not file
// content. It is recognised by its sibling `publicSignals`. Any other `unknown` in a request is a violation.
type ObjectBad<T, D extends unknown[]> = true extends {
  [K in keyof T]-?: K extends 'proof'
    ? T extends { publicSignals: string[] }
      ? false
      : Bad<T[K], Deeper<D>>
    : Bad<T[K], Deeper<D>>;
}[keyof T]
  ? true
  : false;

export type Violates<T> = true extends Bad<T> ? true : false;
