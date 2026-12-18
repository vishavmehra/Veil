// @types/node is not installed (dependencies.md). The source-scanning contract tests read files with these calls.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory(): boolean };
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
// The Excel test fixture (test/parsers/xlsx-fixture.ts) compresses its parts the way Excel does.
declare module 'node:zlib' {
  export function deflateRawSync(data: Uint8Array): Uint8Array;
}
