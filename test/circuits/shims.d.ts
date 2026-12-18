// Minimal ambient types for the circuit tests. The repo has no @types/node, and circom_tester and snarkjs ship no
// types. Delete the node:* and `process` shims if @types/node is ever added.

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}

declare module 'node:path' {
  export const delimiter: string;
  export function resolve(...parts: string[]): string;
}

declare const process: { env: Record<string, string | undefined>; cwd(): string };

declare module 'circom_tester' {
  export interface WasmTester {
    symbols?: Record<string, { varIdx: number }>;
    loadSymbols(): Promise<void>;
    calculateWitness(input: object, sanityCheck?: boolean): Promise<bigint[]>;
    checkConstraints(witness: bigint[]): Promise<void>;
  }
  export function wasm(
    circuit: string,
    options?: { include?: string[]; output?: string; O?: 0 | 1 | 2; recompile?: boolean },
  ): Promise<WasmTester>;
}
