// Types for scripts/identity-file.mjs, so the tests can import it under strict TypeScript.
export function normalizeDomain(input: unknown): string | undefined;
export function run(inputs: {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  readFile: (path: string) => string;
  log: (line: string) => void;
  warn: (line: string) => void;
}): Promise<number>;
