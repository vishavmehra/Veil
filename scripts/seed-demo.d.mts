// Types for scripts/seed-demo.mjs, so the tests can import `run` under strict TypeScript.
export interface SeedData {
  ticket?: unknown;
  fix?: unknown;
  slip?: unknown;
}
export function run(inputs: {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  log: (line: string) => void;
  data?: SeedData;
}): Promise<number>;
