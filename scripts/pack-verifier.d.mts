// Types for scripts/pack-verifier.mjs, so the tests can import it under strict TypeScript.
export const PACKED_NAME: string;
export function packedPolicy(policy: string, scriptHashes: readonly string[], styleHash: string): string;
export function packVerifier(files: Readonly<Record<string, string>>): string;
export function main(): number;
