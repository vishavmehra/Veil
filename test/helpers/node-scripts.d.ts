// @types/node is not installed (dependencies.md). test/scripts/check-guards.test.ts drives git and bash in a scratch
// directory and needs these calls. Merges with the other node:* shims in this folder; delete all of them together if
// @types/node is ever added.
declare module 'node:child_process' {
  export function spawnSync(
    command: string,
    args: readonly string[],
    options: { cwd?: string; env?: Record<string, string>; encoding: 'utf8' },
  ): { status: number | null; stdout: string; stderr: string };
}
declare module 'node:os' {
  export function tmpdir(): string;
}
declare module 'node:fs' {
  export function copyFileSync(from: string, to: string): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module 'node:path' {
  export function dirname(path: string): string;
}
