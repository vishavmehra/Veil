// What every backend function needs from the world, passed in rather than reached for. This is what makes the gate,
// the log and the transport testable with fakes (testing.md §10.2) and keeps platform surprises in `src/store`.
import type { Platform } from './store/platform';
import type { GraphPort } from './store/graph';
import type { Store } from './store/kvs';
import type { SecretStore } from './store/secrets';

export type Rand = (n: number) => Uint8Array;

/** The verification key of a schedule-bound circuit, and every circuit id this site accepts for it. */
export interface Vkey {
  vkey: unknown;
  circuitIds: string[];
}

export interface Deps {
  store: Store;
  secrets: SecretStore;
  platform: Platform;
  /** Teamwork Graph, when this build has it wired (roadmap P1 item 5). Absent: nothing is published and nothing else changes. */
  graph?: GraphPort;
  /** Epoch milliseconds. */
  now(): number;
  rand: Rand;
  /** Forge variable by name. Only `src/agent/providers` reads provider keys through it (I-8). */
  env(name: string): string | undefined;
  /** One structured line: an event name plus ids, counts and rule names. Never a body, a key or a value (constraints §5). */
  log(event: string, meta?: Record<string, string | number | boolean>): void;
  /**
   * Lazy: absent until `npm run build:circuits` has produced the key. `circuitId` is the id a proof names (P1 item 3: the
   * parallel and the staffed circuit each have a key); the caller still checks it is in `circuitIds`.
   */
  loadVkey(circuitId?: string): Promise<Vkey | undefined>;
  /** Groth16 verification (snarkjs in production). Resolves false for a proof that does not verify; may reject on garbage. */
  verifyGroth16(vkey: unknown, publicSignals: string[], proof: unknown): Promise<boolean>;
}

/** Who is calling a resolver, as far as the platform tells us. */
export interface CallContext {
  accountId?: string | undefined;
  /** `context.extension` of the Forge call: for a panel, the issue or request it is open on (SEC-04). Untrusted shape. */
  extension?: unknown;
  /**
   * `context.license` of the Forge call, copied as it came (P2 Marketplace billing). Untrusted shape: only
   * `src/store/licence.ts` reads it. Absent or without a flag it means "no licence reported", which stays unlocked.
   */
  license?: unknown;
}

export const isoOf = (ms: number): string => new Date(ms).toISOString();
