// More of node:fs for test/circuits/ceremony.dry-run.test.ts. @types/node is not installed; these merge with the shims
// in shims.d.ts and test/helpers/. Delete all of them together if @types/node is ever added.
declare module 'node:fs' {
  export function cpSync(from: string, to: string, options?: { recursive?: boolean }): void;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: Uint8Array): void;
}
